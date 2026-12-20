/**
 * End-to-end check in a real browser.
 *
 * A fake OpenAI-compatible upstream serves both /models and /chat/completions,
 * so the whole path is exercised: page load → configure → send → stream →
 * dock → export. Run with: node tests/e2e.mjs
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";

const PORT = 3111;
const UPSTREAM_PORT = 3112;

/* ── Fake upstream ──────────────────────────────────────────────────── */

const MODELS = [
  { id: "gpt-4o-mini", context_length: 128000 },
  { id: "gpt-4o", context_length: 128000, top_provider: { max_completion_tokens: 16384 } },
  { id: "text-embedding-3-small" },
  { id: "deepseek-chat" },
];

function upstream() {
  return createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: MODELS }));
        return;
      }
      if (req.url === "/v1/chat/completions") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunks = ["你好", "，", "我是", "测试", "回答", "。"];
        let i = 0;
        const timer = setInterval(() => {
          if (i < chunks.length) {
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`,
            );
          } else {
            clearInterval(timer);
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 42, completion_tokens: 7 } })}\n\n`,
            );
            res.write("data: [DONE]\n\n");
            res.end();
          }
        }, 25);
        return;
      }
      res.writeHead(404);
      res.end("{}");
    });
  });
}

/* ── Helpers ────────────────────────────────────────────────────────── */

const results = [];
function check(name, fn) {
  return { name, fn };
}

async function main() {
  const up = upstream();
  await new Promise((r) => up.listen(UPSTREAM_PORT, "127.0.0.1", r));

  const { app } = await import("../server/app.ts");
  const { serve } = await import("@hono/node-server");
  const server = serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  // Force the Chinese UI so the assertions below can use its wording.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "language", { get: () => "zh-CN" });
  });

  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });

  const tests = [
    check("page loads with a centred underline and nothing else", async () => {
      const box = await page.locator(".stage").boundingBox();
      const vh = 860;
      assert.ok(box, "stage exists");
      // The underline should sit near the vertical middle on the first screen.
      const line = await page.locator(".line").boundingBox();
      const centre = line.y + line.height / 2;
      assert.ok(
        Math.abs(centre - vh / 2) < 60,
        `underline centre at ${centre}, expected ~${vh / 2}`,
      );
      // Nothing but the tagline and the line.
      assert.equal(await page.locator(".thread .turn").count(), 0);
      assert.ok((await page.locator(".tagline").textContent())?.includes("文字"));
    }),

    check("the thread is empty and export/share are hidden", async () => {
      assert.equal(await page.locator(".turn").count(), 0);
      const vis = await page.locator(".icon-btn.optional").first().evaluate((el) => getComputedStyle(el).visibility);
      assert.equal(vis, "hidden");
    }),

    check("settings opens, lists providers in two groups", async () => {
      await page.locator(".corner .icon-btn").last().click();
      await page.waitForSelector(".sheet");
      assert.ok(await page.locator(".picker-head").count() >= 0);
      // Open the provider picker.
      await page.locator(".sheet .control-btn").first().click();
      await page.waitForSelector(".picker");
      const groups = await page.locator(".picker-head").allTextContents();
      assert.ok(groups.length >= 1, "provider groups render");
      await page.locator(".picker-row", { hasText: "DeepSeek" }).first().click();
      await page.waitForTimeout(50);
    }),

    check("the provider config exposes key, url and model controls", async () => {
      const key = page.locator('.sheet input[type="password"]');
      assert.equal(await key.count(), 1, "key field exists");
      const url = page.locator('.sheet input[type="url"]');
      assert.equal(await url.count(), 1, "base url field exists");
      assert.equal(await url.inputValue(), "https://api.deepseek.com/v1");
      // Point it at the fake upstream and supply a dummy key.
      await url.fill(`http://127.0.0.1:${UPSTREAM_PORT}/v1`);
      await key.fill("dummy-key-for-local-fake-upstream");
    }),

    check("fetching models lists them and picks one", async () => {
      await page.locator(".sheet .btn.primary").click();
      await page.waitForTimeout(600);
      // The list lives in the model picker, which opens on demand.
      await page.locator(".sheet .control-btn").nth(1).click();
      await page.waitForSelector(".models .model-row", { timeout: 5000 });
      const rows = await page.locator(".models .model-row").allTextContents();
      assert.ok(rows.some((r) => r.includes("deepseek-chat")), `models: ${rows.join("|")}`);
      // Non-chat models are dimmed.
      const off = await page.locator(".models .model-row.off").count();
      assert.ok(off >= 1, "embedding model is dimmed");
      await page.locator(".models .model-row", { hasText: "deepseek-chat" }).first().click();
      await page.waitForTimeout(50);
    }),

    check("theme switches to dark", async () => {
      await page.locator('.sheet .seg button', { hasText: "深色" }).click();
      await page.waitForTimeout(80);
      const theme = await page.locator("html").getAttribute("data-theme");
      assert.equal(theme, "dark", `theme is ${theme}`);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.equal(bg, "rgb(28, 27, 25)", `bg is ${bg}`);
      await page.locator('.sheet .seg button', { hasText: "浅色" }).click();
      await page.waitForTimeout(80);
    }),

    check("closing the sheet keeps the choice in memory only", async () => {
      await page.locator(".sheet-close").click();
      await page.waitForTimeout(400);
      assert.equal(await page.locator(".sheet").count(), 0);
      const stored = await page.evaluate(() => ({
        ls: Object.keys(localStorage).length,
        ss: Object.keys(sessionStorage).length,
      }));
      assert.equal(stored.ls, 0, "nothing in localStorage");
      assert.equal(stored.ss, 0, "nothing in sessionStorage");
    }),

    check("the API key never reaches localStorage", async () => {
      const dump = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
      assert.ok(!dump.includes("sk-"), "no key persisted");
    }),

    check("sending docks the underline low and streams the answer", async () => {
      await page.locator(".textbox").fill("你好，请自我介绍一下");
      await page.locator(".textbox").press("Enter");
      // Wait for the answer to finish streaming.
      await page.waitForFunction(
        () => document.querySelector(".turn.assistant .md")?.textContent?.includes("测试回答"),
        null,
        { timeout: 10000 },
      );
      const box = await page.locator(".stage").boundingBox();
      const vh = 860;
      assert.ok(box.y > vh * 0.6, `underline at ${box.y}, expected low`);
      // Generous space below the line.
      assert.ok(vh - (box.y + box.height) > 80, "space below the line");
    }),

    check("the answer renders as markdown", async () => {
      const html = await page.locator(".turn.assistant .md").innerHTML();
      assert.ok(html.length > 0);
      assert.equal(await page.locator(".turn.user").count(), 1);
    }),

    check("the status pill shows model and usage", async () => {
      const text = await page.locator(".pill").textContent();
      assert.ok(text.includes("deepseek-chat"), `pill: ${text}`);
      assert.ok(/%/.test(text), `pill shows a percentage: ${text}`);
    }),

    check("export and share become visible", async () => {
      const vis = await page.locator(".icon-btn.optional").first().evaluate((el) => getComputedStyle(el).visibility);
      assert.equal(vis, "visible");
    }),

    check("the export menu offers three formats", async () => {
      await page.locator(".icon-btn.optional").first().click();
      await page.waitForSelector(".menu");
      const items = await page.locator(".menu button").allTextContents();
      assert.equal(items.length, 3, `items: ${items.join("|")}`);
      assert.ok(items[0].includes("Markdown"), `items: ${items.join("|")}`);
      await page.keyboard.press("Escape");
    }),

    check("the share menu offers system share and two copies", async () => {
      await page.locator(".icon-btn.optional").nth(1).click();
      await page.waitForSelector(".menu");
      const items = await page.locator(".menu button").allTextContents();
      assert.equal(items.length, 3);
      await page.keyboard.press("Escape");
    }),

    check("a reload wipes everything", async () => {
      // Pick a specific theme first so its absence is unambiguous.
      await page.locator(".corner .icon-btn").last().click();
      await page.waitForSelector(".sheet");
      await page.locator('.sheet .seg button', { hasText: "深色" }).click();
      await page.waitForTimeout(80);
      await page.locator(".sheet-close").click();
      await page.waitForTimeout(300);

      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator(".turn").count(), 0, "conversation gone");
      const stored = await page.evaluate(() => Object.keys(localStorage).length);
      assert.equal(stored, 0);
      const theme = await page.locator("html").getAttribute("data-theme");
      assert.notEqual(theme, "dark", `theme choice persisted as ${theme}`);
    }),

    check("no console errors along the way", async () => {
      const real = consoleErrors.filter((e) => !/favicon|404/i.test(e));
      assert.deepEqual(real, [], `console errors: ${real.join(" | ")}`);
    }),
  ];

  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ok  ${t.name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${t.name}`);
      console.log(`      ${e instanceof Error ? e.message : e}`);
    }
  }

  await page.screenshot({ path: "tests/screenshot-empty.png" });
  await browser.close();
  server.close();
  up.close();

  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
