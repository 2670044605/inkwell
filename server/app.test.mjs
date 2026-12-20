/**
 * Backend tests. A tiny fake upstream speaks both wire protocols, so every
 * test exercises the real HTTP path: our server → upstream → NDJSON back.
 *
 *   node --test server/app.test.mjs
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { app } from "./app.ts";

/* ── fake upstream ──────────────────────────────────────────────────── */

function sse(res, frames) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const f of frames) res.write(f);
  res.end();
}

/** `data: <json>\n\n` — one SSE frame carrying a JSON payload. */
const frame = (obj) => `data: ${JSON.stringify(obj)}\n\n`;
const delta = (d, extra = {}) => frame({ choices: [{ delta: d }], ...extra });

const OPENAI_FRAMES = [
  delta({ reasoning_content: "嗯，" }),
  delta({ content: "你好" }),
  delta({ content: "，世界" }),
  delta({}, { usage: { prompt_tokens: 12, completion_tokens: 4 } }),
  "data: [DONE]\n\n",
];

const aframe = (type, rest = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`;

const ANTHROPIC_FRAMES = [
  aframe("message_start", { message: { usage: { input_tokens: 9 } } }),
  aframe("content_block_delta", { delta: { type: "thinking_delta", thinking: "想一想" } }),
  aframe("ping"),
  aframe("content_block_delta", { delta: { type: "text_delta", text: "Hello" } }),
  aframe("content_block_delta", { delta: { type: "text_delta", text: " there" } }),
  aframe("message_delta", { usage: { output_tokens: 3 } }),
  aframe("message_stop"),
];

/** Records the last request and replies with canned frames. */
function fakeUpstream(t, handler) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const hit = { url: req.url, method: req.method, headers: req.headers, body: body ? JSON.parse(body) : null };
      seen.push(hit);
      handler(hit, res);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      t.after(() => new Promise((r) => server.close(r)));
      resolve({ base, seen });
    });
  });
}

async function post(path, payload) {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, text, events: text.trim() ? text.trim().split("\n").map((l) => JSON.parse(l)) : [] };
}

const provider = (base, apiStyle = "openai", extra = {}) => ({
  baseUrl: base,
  apiKey: "sk-test",
  apiStyle,
  ...extra,
});

const join = (events, type) =>
  events
    .filter((e) => e.t === type)
    .map((e) => e.v)
    .join("");

/* ── tests ──────────────────────────────────────────────────────────── */

test("health", async () => {
  const res = await app.request("/api/health");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test("security headers are set on every response", async () => {
  const res = await app.request("/api/health");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
});

test("rejects a provider without a valid base URL", async () => {
  const r = await post("/api/chat", { provider: { baseUrl: "ftp://x", apiKey: "", apiStyle: "openai" }, model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 400);
  assert.match(JSON.parse(r.text).error, /Base URL/);
});

test("rejects an unknown apiStyle", async () => {
  const r = await post("/api/models", { provider: { baseUrl: "http://127.0.0.1:1", apiKey: "", apiStyle: "grpc" } });
  assert.equal(r.status, 400);
});

test("rejects an empty conversation", async () => {
  const r = await post("/api/chat", {
    provider: provider("http://127.0.0.1:1"),
    model: "m",
    messages: [{ role: "user", content: "   " }],
  });
  assert.equal(r.status, 400);
  assert.match(JSON.parse(r.text).error, /为空/);
});

test("rejects a malformed JSON body", async () => {
  const res = await app.request("/api/chat", { method: "POST", body: "{nope" });
  assert.equal(res.status, 400);
});

test("rejects an oversized body", async () => {
  const big = "x".repeat(2 * 1024 * 1024 + 10);
  const r = await post("/api/chat", {
    provider: provider("http://127.0.0.1:1"),
    model: "m",
    messages: [{ role: "user", content: big }],
  });
  assert.equal(r.status, 413);
});

test("OpenAI: streams text and reasoning separately, with usage", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, OPENAI_FRAMES));
  const r = await post("/api/chat", {
    provider: provider(base),
    model: "gpt-x",
    system: "be brief",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "again" },
    ],
    temperature: 0.5,
    maxTokens: 99,
  });
  assert.equal(r.status, 200);
  assert.equal(join(r.events, "r"), "嗯，");
  assert.equal(join(r.events, "d"), "你好，世界");
  assert.deepEqual(r.events.find((e) => e.t === "u"), { t: "u", input: 12, output: 4 });
  assert.equal(r.events.at(-1).t, "ok");

  const hit = seen[0];
  assert.equal(hit.url, "/chat/completions");
  assert.equal(hit.headers.authorization, "Bearer sk-test");
  assert.equal(hit.body.model, "gpt-x");
  assert.equal(hit.body.stream, true);
  assert.equal(hit.body.temperature, 0.5);
  assert.equal(hit.body.max_tokens, 99);
  assert.deepEqual(hit.body.messages, [
    { role: "system", content: "be brief" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "again" },
  ]);
});

test("OpenAI: omits temperature / max_tokens when the client sends none", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, OPENAI_FRAMES));
  await post("/api/chat", { provider: provider(base), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal("temperature" in seen[0].body, false);
  assert.equal("max_tokens" in seen[0].body, false);
});

test("OpenAI: no Authorization header when the key is blank", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, OPENAI_FRAMES));
  await post("/api/chat", { provider: provider(base, "openai", { apiKey: "" }), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal("authorization" in seen[0].headers, false);
});

test("OpenAI: custom headers are merged in, lowercased", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, OPENAI_FRAMES));
  await post("/api/chat", {
    provider: provider(base, "openai", { headers: { "X-Title": "inkwell", REFERER: "https://example.com" } }),
    model: "m",
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(seen[0].headers["x-title"], "inkwell");
  assert.equal(seen[0].headers.referer, "https://example.com");
});

test("OpenAI: a vendor 401 is passed through with its message", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
  });
  const r = await post("/api/chat", { provider: provider(base), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 401);
  assert.match(JSON.parse(r.text).error, /401.*Incorrect API key/);
});

test("OpenAI: a vendor 500 becomes our 502", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) => {
    res.writeHead(500);
    res.end("boom");
  });
  const r = await post("/api/chat", { provider: provider(base), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 502);
});

test("OpenAI: an unreachable upstream is reported as 502", async () => {
  const r = await post("/api/chat", { provider: provider("http://127.0.0.1:1"), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 502);
  assert.match(JSON.parse(r.text).error, /无法连接/);
});

test("OpenAI: an error frame mid-stream becomes an error event", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) =>
    sse(res, [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`,
      `data: ${JSON.stringify({ error: { message: "rate limited" } })}\n\n`,
    ]),
  );
  const r = await post("/api/chat", { provider: provider(base), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 200);
  assert.equal(join(r.events, "d"), "partial");
  assert.deepEqual(r.events.filter((e) => e.t === "e"), [{ t: "e", message: "rate limited" }]);
  // A terminal "ok" is still emitted so the client always sees a clean end-of-stream.
  assert.equal(r.events.at(-1).t, "ok");
});

test("OpenAI: an SSE frame split across TCP chunks is reassembled", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    // Write "你好，世界" as two deltas, each chopped into odd byte boundaries.
    const buf = Buffer.from(delta({ content: "你好，" }) + delta({ content: "世界" }) + "data: [DONE]\n\n");
    for (let i = 0; i < buf.length; i += 7) res.write(buf.subarray(i, i + 7));
    res.end();
  });
  const r = await post("/api/chat", { provider: provider(base), model: "m", messages: [{ role: "user", content: "hi" }] });
  assert.equal(join(r.events, "d"), "你好，世界");
  assert.equal(r.events.at(-1).t, "ok");
});

test("Anthropic: sends x-api-key + version, merges same-role turns, streams text and thinking", async (t) => {
  const { base, seen } = await fakeUpstream(t, (hit, res) => {
    assert.equal(hit.url, "/v1/messages");
    sse(res, ANTHROPIC_FRAMES);
  });
  const r = await post("/api/chat", {
    provider: provider(base, "anthropic", { anthropicVersion: "2023-06-01" }),
    model: "claude-x",
    system: "sys",
    messages: [
      { role: "user", content: "a" },
      { role: "user", content: "b" },
      { role: "assistant", content: "c" },
    ],
    maxTokens: 77,
  });
  assert.equal(r.status, 200);
  assert.equal(join(r.events, "r"), "想一想");
  assert.equal(join(r.events, "d"), "Hello there");
  // Usage arrives in pieces: input at the start, output at the end. Every
  // "u" carries running totals, so the LAST one is the complete picture.
  const usageEvents = r.events.filter((e) => e.t === "u");
  assert.deepEqual(usageEvents[0], { t: "u", input: 9, output: 0 });
  assert.deepEqual(usageEvents.at(-1), { t: "u", input: 9, output: 3 });
  assert.equal(r.events.at(-1).t, "ok");

  const hit = seen[0];
  assert.equal(hit.headers["x-api-key"], "sk-test");
  assert.equal(hit.headers["anthropic-version"], "2023-06-01");
  assert.equal(hit.body.system, "sys");
  assert.equal(hit.body.max_tokens, 77);
  // user a + user b merge into one turn; the trailing assistant turn is legal
  // (Anthropic only rejects a *leading* assistant message) and is kept.
  assert.deepEqual(hit.body.messages, [
    { role: "user", content: "a\n\nb" },
    { role: "assistant", content: "c" },
  ]);
});

test("Anthropic: drops a leading assistant turn", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, ANTHROPIC_FRAMES));
  await post("/api/chat", {
    provider: provider(base, "anthropic"),
    model: "m",
    messages: [
      { role: "assistant", content: "earlier" },
      { role: "user", content: "hi" },
    ],
  });
  assert.deepEqual(seen[0].body.messages, [{ role: "user", content: "hi" }]);
});

test("Anthropic: default version header when none is given", async (t) => {
  const { base, seen } = await fakeUpstream(t, (_hit, res) => sse(res, ANTHROPIC_FRAMES));
  await post("/api/chat", {
    provider: provider(base, "anthropic", { anthropicVersion: "" }),
    model: "m",
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(seen[0].headers["anthropic-version"], "2023-06-01");
});

test("models: normalises OpenAI-style and Anthropic-style lists", async (t) => {
  const { base, seen } = await fakeUpstream(t, (hit, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        hit.url.startsWith("/v1/models")
          ? { data: [{ id: "claude-x" }, { id: "claude-x" }, { id: "claude-y" }] }
          : {
              data: [
                { id: "gpt-x", context_length: 64000, top_provider: { max_completion_tokens: 4096 } },
                { id: "text-embedding-3-small" },
                { id: "dupe" },
                { id: "dupe" },
              ],
            },
      ),
    );
  });
  const a = await post("/api/models", { provider: provider(base) });
  assert.equal(seen[0].url, "/models");
  assert.deepEqual(
    JSON.parse(a.text).models.map((m) => m.id),
    ["gpt-x", "text-embedding-3-small", "dupe"],
  );

  const b = await post("/api/models", { provider: provider(base, "anthropic") });
  assert.equal(seen[1].url, "/v1/models?limit=1000");
  assert.deepEqual(JSON.parse(b.text).models.map((m) => m.id), ["claude-x", "claude-y"]);
});

test("models: published limits override the inferred window", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) => {
    res.writeHead(200);
    res.end(JSON.stringify({ data: [{ id: "weird-model", context_length: 1234567 }] }));
  });
  const a = await post("/api/models", { provider: provider(base) });
  const m = JSON.parse(a.text).models[0];
  assert.equal(m.contextWindow, 1234567);
  assert.equal(m.published, true);
  assert.match(m.tags.join("|"), /1\.2M 上下文/);
});

test("models: vendor error is passed through", async (t) => {
  const { base } = await fakeUpstream(t, (_hit, res) => {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "denied" }));
  });
  const r = await post("/api/models", { provider: provider(base) });
  assert.equal(r.status, 403);
  assert.match(JSON.parse(r.text).error, /403.*denied/);
});

test("static: unknown API route is JSON 404", async () => {
  const res = await app.request("/api/nope");
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "接口不存在");
});
