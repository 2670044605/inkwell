/**
 * 墨井 Inkwell — HTTP entry point.
 *
 *   POST /api/models   list models from an upstream provider
 *   POST /api/chat     streaming chat proxy (NDJSON in, NDJSON out)
 *   GET  /api/health   liveness
 *   *                  static SPA from ./public (built by Vite)
 *
 * The server holds no state and stores no keys: every request carries the
 * provider config it needs, and the browser keeps that in localStorage.
 * `app` is exported so the dev server and the tests can mount it directly.
 */

import { serveStatic } from "@hono/node-server/serve-static";
import { Context, Hono } from "hono";
import type { ChatRequest, ModelsRequest } from "../shared/types.ts";
import { estimateMessages } from "../shared/tokens.ts";
import { UpstreamError, chat, listModels } from "./upstream.ts";

const app = new Hono();
const MAX_BODY = 2 * 1024 * 1024;

app.use("*", async (c, next) => {
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
  c.header("x-frame-options", "DENY");
  c.header(
    "content-security-policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
      "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true }));

app.onError((err, c) => {
  if (err instanceof UpstreamError) {
    // 4xx from the vendor is reported as-is so the client can show the reason;
    // its 5xx is folded into our own 502 so the browser does not mistake it for ours.
    const status = err.status >= 400 && err.status < 500 ? err.status : 502;
    return c.json({ error: err.message }, status as 400);
  }
  const msg = err instanceof Error ? err.message : String(err);
  const syntax = err instanceof SyntaxError;
  console.error("[inkwell]", msg);
  return c.json({ error: syntax ? "请求体不是合法 JSON" : "服务器内部错误" }, syntax ? 400 : 500);
});

async function readJson<T>(c: Context): Promise<T> {
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_BODY) throw new UpstreamError(413, "请求体过大");
  // Read the raw body first so the limit also holds for chunked requests.
  const raw = await c.req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY) throw new UpstreamError(413, "请求体过大");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new SyntaxError("bad json");
  }
  return body as T;
}

function validateProvider(p: ChatRequest["provider"] | undefined): asserts p {
  if (!p || typeof p !== "object") throw new UpstreamError(400, "缺少 provider 配置");
  if (typeof p.baseUrl !== "string" || !/^https?:\/\//i.test(p.baseUrl)) {
    throw new UpstreamError(400, "Base URL 必须以 http:// 或 https:// 开头");
  }
  if (p.apiStyle !== "openai" && p.apiStyle !== "anthropic") {
    throw new UpstreamError(400, "未知的接口协议");
  }
  if (p.apiKey != null && typeof p.apiKey !== "string") throw new UpstreamError(400, "API Key 格式有误");
  if (p.headers != null && typeof p.headers !== "object") throw new UpstreamError(400, "请求头格式有误");
}

/* POST /api/models */
app.post("/api/models", async (c) => {
  const body = await readJson<ModelsRequest>(c);
  validateProvider(body.provider);
  const models = await listModels(body.provider);
  return c.json({ models });
});

/* POST /api/chat */
app.post("/api/chat", async (c) => {
  const body = await readJson<ChatRequest>(c);
  validateProvider(body.provider);
  if (typeof body.model !== "string" || !body.model.trim()) throw new UpstreamError(400, "请先选择一个模型");
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new UpstreamError(400, "对话内容为空");
  }
  if (body.messages.length > 2000) throw new UpstreamError(413, "对话轮数过多，请先压缩上下文");

  const messages = body.messages
    .map((m) => ({
      role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: String(m.content ?? ""),
    }))
    .filter((m) => m.content.trim().length > 0);
  if (!messages.length) throw new UpstreamError(400, "对话内容为空");

  const req: ChatRequest = {
    provider: body.provider,
    model: body.model.trim(),
    messages,
    system: typeof body.system === "string" ? body.system.slice(0, 32_000) : undefined,
    temperature:
      typeof body.temperature === "number" && Number.isFinite(body.temperature)
        ? Math.min(2, Math.max(0, body.temperature))
        : undefined,
    maxTokens:
      typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) && body.maxTokens >= 1
        ? Math.min(1_000_000, Math.floor(body.maxTokens))
        : undefined,
  };

  console.log(
    `[chat] model=${req.model} msgs=${req.messages.length} ~${estimateMessages(req.messages, req.system)}tok`,
  );
  return chat(req);
});

/* Static SPA — production only; in dev Vite serves the client. */
app.use(
  "*",
  serveStatic({
    root: "./public",
    rewriteRequestPath: (p) => (p.startsWith("/api/") ? "/__not_found__" : p),
  }),
);
app.notFound((c) => {
  if (c.req.path.startsWith("/api/")) return c.json({ error: "接口不存在" }, 404);
  return c.html(
    '<!doctype html><meta charset="utf-8"><title>墨井</title><body style="font:15px system-ui;color:#777;background:#f6f2e8;padding:12vh 10vw;line-height:1.8">' +
      "页面还未构建。开发模式请访问 Vite 的地址，或先运行 <code>npm run build</code>。</body>",
    404,
  );
});

export { app };
