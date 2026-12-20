/**
 * Capability inference + token estimation.
 *
 *   node --test shared/capabilities.test.mjs
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { describeModel, formatTokens, tagsText } from "./capabilities.ts";
import { estimateTokens, estimateMessages, isContextOverflow } from "./tokens.ts";

const ctx = (id) => describeModel(id).contextWindow;
const caps = (id) => describeModel(id).caps;

test("formatTokens rounds sensibly", () => {
  assert.equal(formatTokens(1000), "1K");
  assert.equal(formatTokens(128_000), "128K");
  assert.equal(formatTokens(200_000), "200K");
  assert.equal(formatTokens(1_000_000), "1M");
  assert.equal(formatTokens(1_047_576), "1M");
  assert.equal(formatTokens(1_234_567), "1.2M");
  assert.equal(formatTokens(10_500_000), "11M");
  assert.equal(formatTokens(0), "");
});

test("OpenAI family", () => {
  const gpt5 = describeModel("gpt-5");
  assert.equal(gpt5.contextWindow, 400_000);
  assert.equal(gpt5.caps.reasoning, true);
  assert.equal(gpt5.caps.vision, true);
  const o3 = describeModel("o3-mini");
  assert.equal(o3.contextWindow, 200_000);
  assert.equal(o3.caps.reasoning, true);
  assert.equal(describeModel("gpt-4o-mini").contextWindow, 128_000);
  assert.equal(describeModel("gpt-4.1").contextWindow, 1_000_000);
  // An explicit window in the id wins for marker families.
  assert.equal(ctx("gpt-4-32k"), 32_000);
  assert.equal(ctx("gpt-4"), 8_000);
  assert.equal(ctx("gpt-3.5-turbo-16k"), 16_000);
});

test("non-chat models are flagged and stripped of capabilities", () => {
  for (const id of [
    "text-embedding-3-small",
    "text-embedding-v3",
    "dall-e-3",
    "gpt-image-1",
    "whisper-1",
    "tts-1-hd",
    "qwen-tts",
    "text-moderation-latest",
    "bge-m3",
    "qwen-image-plus",
  ]) {
    const m = describeModel(id);
    assert.equal(m.caps.chat, false, id);
    assert.equal(m.caps.reasoning, false, id);
    assert.equal(m.caps.vision, false, id);
    assert.equal(tagsText(m), "非对话模型", id);
  }
  // "vision" contains no false positive for chat models; "clip" should not hit "claude".
  assert.equal(caps("claude-sonnet-4-5").chat, true);
  assert.equal(caps("gemini-2.5-flash").chat, true);
});

test("Anthropic family", () => {
  const opus = describeModel("claude-opus-4-5");
  assert.equal(opus.contextWindow, 200_000);
  assert.equal(opus.caps.reasoning, true);
  assert.equal(opus.caps.vision, true);
  assert.equal(caps("claude-3-5-haiku-20241022").reasoning, false);
  assert.equal(ctx("claude-3-5-haiku-20241022"), 200_000);
});

test("Gemini family", () => {
  assert.equal(ctx("gemini-2.5-pro"), 1_000_000);
  assert.equal(caps("gemini-2.5-flash").reasoning, true);
  assert.equal(ctx("gemini-1.5-pro"), 2_000_000);
  assert.equal(ctx("models/gemini-2.0-flash"), 1_000_000);
});

test("Chinese vendors", () => {
  assert.equal(ctx("deepseek-chat"), 128_000);
  assert.equal(ctx("deepseek-reasoner"), 128_000);
  assert.equal(caps("deepseek-reasoner").reasoning, true);
  assert.equal(ctx("deepseek-v4-flash"), 1_000_000);
  assert.equal(ctx("kimi-k2.5"), 256_000);
  assert.equal(caps("moonshot-v1-128k").vision, false);
  assert.equal(ctx("moonshot-v1-32k"), 32_000);
  assert.equal(ctx("glm-4-plus"), 128_000);
  assert.equal(ctx("glm-4.5"), 128_000);
  assert.equal(caps("glm-4.5").reasoning, true);
  assert.equal(ctx("glm-4.5v"), 64_000);
  assert.equal(caps("glm-4.5v").vision, true);
  assert.equal(caps("glm-4.5v").tools, false);
  assert.equal(ctx("qwen-plus"), 1_000_000);
  assert.equal(ctx("qwen3-235b-a22b"), 128_000);
  assert.equal(ctx("qwen-long"), 10_000_000);
  assert.equal(caps("qwen3-max").reasoning, true);
  assert.equal(ctx("doubao-seed-1-6-250615"), 256_000);
  assert.equal(ctx("MiniMax-M2"), 204_000);
  assert.equal(ctx("step-2-16k"), 128_000);
  assert.equal(ctx("hunyuan-t1-latest"), 96_000);
  assert.equal(ctx("ernie-4.5-turbo-128k"), 128_000);
  assert.equal(ctx("ernie-speed-128k"), 128_000);
});

test("open-weight families on aggregators", () => {
  assert.equal(ctx("meta-llama/llama-4-scout"), 1_000_000);
  assert.equal(ctx("meta-llama/llama-3.1-70b-instruct"), 128_000);
  assert.equal(ctx("meta-llama/llama-3-8b-instruct"), 8_000);
  assert.equal(ctx("deepseek/deepseek-r1-0528"), 128_000);
  assert.equal(caps("qwen/qwen3-32b").reasoning, true);
  assert.equal(ctx("qwen/qwen3-32b"), 128_000);
  assert.equal(caps("qwen/qwen2.5-72b-instruct").reasoning, false);
  assert.equal(ctx("qwen/qwen2.5-72b-instruct"), 128_000);
});

test("published metadata wins over inference and is flagged", () => {
  const m = describeModel("gpt-4o", { c: 999_999 });
  assert.equal(m.contextWindow, 999_999);
  assert.equal(m.published, true);
  assert.equal(describeModel("gpt-4o").published, false);
  // Garbage published values are ignored; numeric strings are accepted.
  assert.equal(describeModel("gpt-4o", { c: -5 }).contextWindow, 128_000);
  assert.equal(describeModel("gpt-4o", { c: "abc" }).contextWindow, 128_000);
  assert.equal(describeModel("gpt-4o", { c: "70000" }).contextWindow, 70_000);
  // Published output limit is honoured too.
  assert.equal(describeModel("gpt-4o", { o: 9999 }).maxOutput, 9999);
  // Inferred windows are labelled "约".
  assert.match(describeModel("gpt-4o").tags.at(-1), /^约 128K 上下文$/);
  assert.match(describeModel("gpt-4o", { c: 128_000 }).tags.at(-1), /^128K 上下文$/);
});

test("unknown ids get a conservative default and stay chat-capable", () => {
  const m = describeModel("totally-unknown-model-v9");
  assert.equal(m.contextWindow, 128_000);
  assert.equal(m.maxOutput, 8_000);
  assert.equal(m.caps.chat, true);
  assert.equal(m.caps.reasoning, false);
  assert.equal(m.caps.vision, false);
  // But a window marker in the id is still honoured.
  assert.equal(ctx("totally-unknown-model-200k"), 200_000);
  assert.equal(ctx("totally-unknown-model-1m"), 1_000_000);
});

/* ── tokens ────────────────────────────────────────────────────────── */

test("estimateTokens: CJK ≈ 1/char, Latin ≈ 1/3 chars", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("你好世界"), 4);
  assert.equal(estimateTokens("hello world"), 4); // 11 chars / 3 → 3.67 → 4
  assert.equal(estimateTokens("你好 world"), 4); // 2 CJK + ceil(6/3)
});

test("estimateMessages adds framing and applies the calibration ratio", () => {
  const base = estimateMessages([{ content: "hello" }]);
  assert.ok(base > estimateTokens("hello"));
  assert.equal(estimateMessages([{ content: "hello" }], "", 2), base * 2);
  assert.ok(estimateMessages([{ content: "hello" }], "system prompt") > base);
});

test("isContextOverflow recognises the usual vendor wordings", () => {
  for (const s of [
    "This model's maximum context length is 128000 tokens",
    "prompt is too long: 250000 tokens > 200000 maximum",
    "The input length exceeds the model's context window",
    "exceeds the maximum number of tokens allowed",
  ]) {
    assert.equal(isContextOverflow(s), true, s);
  }
  assert.equal(isContextOverflow("rate limited"), false);
});

test("estimateTokens: 你好 world", () => {
  // "你好" = 2 CJK; " world" = 6 other chars → 2 + ceil(6/3) = 4.
  assert.equal(estimateTokens("你好 world"), 4);
});
