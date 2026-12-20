/**
 * Visual capture — the three states of the page, in both themes.
 * node tests/shots.mjs
 */

import { createServer } from "node:http";
import { chromium } from "playwright";
import { app } from "../server/app.ts";
import { serve } from "@hono/node-server";

const up = createServer((req, res) => {
  if (req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "deepseek-chat", context_length: 128000 }] }));
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const parts = [
      "写代码的时候，",
      "我更喜欢先想清楚**结构**，",
      "再动手写细节。\n\n",
      "比如这样：\n\n",
      "```ts\nfunction sum(xs: number[]): number {\n  return xs.reduce((a, b) => a + b, 0);\n}\n```\n\n",
      "这样每一行都问心无愧。",
    ];
    let i = 0;
    const timer = setInterval(() => {
      if (i < parts.length) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] })}\n\n`);
      } else {
        clearInterval(timer);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 120, completion_tokens: 88 } })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }, 40);
  });
});
await new Promise((r) => up.listen(3112, "127.0.0.1", r));
const server = serve({ fetch: app.fetch, port: 3111, hostname: "127.0.0.1" });

const browser = await chromium.launch();

for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "language", { get: () => "zh-CN" });
  });
  await page.goto("http://127.0.0.1:3111/", { waitUntil: "networkidle" });

  await page.screenshot({ path: `tests/shot-${scheme}-empty.png` });

  // Configure.
  await page.locator(".corner .icon-btn").last().click();
  await page.waitForSelector(".sheet");
  await page.locator(".sheet .control-btn").first().click();
  await page.waitForSelector(".picker");
  await page.locator(".picker-row", { hasText: "DeepSeek" }).first().click();
  await page.locator('.sheet input[type="url"]').fill("http://127.0.0.1:3112/v1");
  await page.locator('.sheet input[type="password"]').fill("dummy-key");
  await page.locator(".sheet .btn.primary").click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `tests/shot-${scheme}-settings.png` });
  await page.locator(".sheet-close").click();
  await page.waitForTimeout(400);

  // Talk.
  await page.locator(".textbox").fill("写代码时你怎么安排结构？");
  await page.locator(".textbox").press("Enter");
  await page.waitForFunction(
    () => document.querySelector(".turn.assistant .md")?.textContent?.includes("问心无愧"),
    null,
    { timeout: 10000 },
  );
  await page.waitForTimeout(600);
  await page.screenshot({ path: `tests/shot-${scheme}-thread.png` });

  await page.close();
}

await browser.close();
server.close();
up.close();
console.log("shots written");
