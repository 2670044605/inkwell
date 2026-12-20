/**
 * Live check against the deployed site.
 *   node tests/live-check.mjs
 */
import { chromium } from "playwright";

const URL = process.env.LIVE_URL ?? "https://ink.jerrylabs.dev/";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
await page.addInitScript(() => {
  Object.defineProperty(navigator, "language", { get: () => "zh-CN" });
});

const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(URL, { waitUntil: "networkidle" });

const line = await page.locator(".line").boundingBox();
const stage = await page.locator(".stage").boundingBox();
const tagline = await page.locator(".tagline").textContent();
const title = await page.title();
const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);

console.log(`title:        ${title}`);
console.log(`tagline:      ${tagline}`);
console.log(`background:   ${bg}`);
console.log(`font-family:  ${font.slice(0, 60)}`);
console.log(`underline y:  ${Math.round(line.y)} (viewport 860, centre 430)`);
console.log(`turns:        ${await page.locator(".turn").count()}`);
console.log(`corner btns:  ${await page.locator(".corner .icon-btn").count()}`);
console.log(`storage:      ${JSON.stringify(await page.evaluate(() => ({ ls: Object.keys(localStorage).length, ss: Object.keys(sessionStorage).length })))}`);

// The settings sheet must open and list providers.
await page.locator(".corner .icon-btn").last().click();
await page.waitForSelector(".sheet");
await page.locator(".sheet .control-btn").first().click();
await page.waitForSelector(".picker");
const groups = await page.locator(".picker-head").allTextContents();
const rows = await page.locator(".picker-row").count();
console.log(`provider groups: ${groups.join(" / ")} (${rows} providers)`);
await page.screenshot({ path: "tests/live-settings.png" });

await page.locator(".sheet-close").click();
await page.waitForTimeout(400);
await page.screenshot({ path: "tests/live-empty.png" });

console.log(`console errors: ${errors.length ? errors.join(" | ") : "none"}`);
await browser.close();
process.exit(errors.length ? 1 : 0);
