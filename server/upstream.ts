/**
 * Upstream adapters. Each adapter turns our neutral ChatRequest into the
 * vendor's wire format and turns the vendor's SSE stream back into
 * StreamEvents. The server never buffers a whole answer — chunks are parsed
 * off the wire and forwarded as they arrive.
 */

import type { ChatRequest, ModelInfo, StreamEvent, UpstreamConfig } from "../shared/types.ts";
import { describeModel } from "../shared/capabilities.ts";

export class UpstreamError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TIMEOUT_MS = 10 * 60 * 1000;

function trimBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function readError(res: Response): Promise<UpstreamError> {
  const raw = await res.text().catch(() => "");
  let detail = raw.slice(0, 400);
  try {
    const j = JSON.parse(raw);
    const m =
      j?.error?.message ??
      j?.message ??
      j?.msg ??
      j?.error?.msg ??
      (typeof j?.error === "string" ? j.error : null);
    if (typeof m === "string" && m) detail = m;
  } catch {
    /* not JSON — keep the raw slice */
  }
  if (res.status === 401) detail = `鉴权失败（401）：${detail}`;
  else if (res.status === 403) detail = `被拒绝（403）：${detail}`;
  else if (res.status === 404) detail = `接口或模型不存在（404）：${detail}`;
  else if (res.status === 429) detail = `请求过于频繁或额度不足（429）：${detail}`;
  return new UpstreamError(res.status, detail);
}

function buildHeaders(cfg: UpstreamConfig, accept: string): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json", accept };
  if (cfg.apiStyle === "anthropic") {
    h["x-api-key"] = cfg.apiKey;
    h["anthropic-version"] = cfg.anthropicVersion?.trim() || "2023-06-01";
  } else if (cfg.apiKey) {
    h.authorization = `Bearer ${cfg.apiKey}`;
  }
  for (const [k, v] of Object.entries(cfg.headers ?? {})) {
    if (k && v != null) h[k.toLowerCase()] = String(v);
  }
  return h;
}

/* ── Model listing ──────────────────────────────────────────────────── */

interface RawModel {
  id?: unknown;
  name?: unknown;
  context_length?: unknown;
  context_window?: unknown;
  max_context_length?: unknown;
  input_token_limit?: unknown;
  output_token_limit?: unknown;
  max_output_tokens?: unknown;
  top_provider?: { max_completion_tokens?: unknown; context_length?: unknown };
}

function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** Context/output metadata a vendor published for one model, or undefined. */
export function publishedLimits(r: RawModel | undefined): { c?: number; o?: number } | undefined {
  if (!r) return undefined;
  const c =
    num(r.context_length) ||
    num(r.context_window) ||
    num(r.max_context_length) ||
    num(r.top_provider?.context_length) ||
    num(r.input_token_limit);
  const o = num(r.output_token_limit) || num(r.max_output_tokens) || num(r.top_provider?.max_completion_tokens);
  return c || o ? { c: c || undefined, o: o || undefined } : undefined;
}

export async function listModels(cfg: UpstreamConfig): Promise<ModelInfo[]> {
  const base = trimBase(cfg.baseUrl);
  const url = cfg.apiStyle === "anthropic" ? `${base}/v1/models?limit=1000` : `${base}/models`;
  const res = await fetch(url, {
    headers: buildHeaders(cfg, "application/json"),
    signal: AbortSignal.timeout(30_000),
  }).catch((e: Error) => {
    throw new UpstreamError(502, `无法连接到上游：${e.message}`);
  });
  if (!res.ok) throw await readError(res);
  const j = (await res.json().catch(() => ({}))) as { data?: RawModel[]; models?: RawModel[] };
  const rows = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
  const seen = new Map<string, RawModel>();
  for (const r of rows) {
    const id = String(r?.id ?? r?.name ?? "");
    if (id && !seen.has(id)) seen.set(id, r);
  }
  return [...seen].map(([id, r]) => describeModel(id, publishedLimits(r)));
}

/* ── Request bodies ─────────────────────────────────────────────────── */

function openaiBody(req: ChatRequest): string {
  const body: Record<string, unknown> = {
    model: req.model,
    messages: [
      ...(req.system ? [{ role: "system", content: req.system }] : []),
      ...req.messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    stream: true,
    stream_options: { include_usage: true },
  };
  if (req.temperature != null) body.temperature = req.temperature;
  if (req.maxTokens != null) body.max_tokens = req.maxTokens;
  return JSON.stringify(body);
}

function anthropicBody(req: ChatRequest): string {
  // Anthropic requires alternating user/assistant turns and no leading assistant.
  const msgs: { role: string; content: string }[] = [];
  for (const m of req.messages) {
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === m.role) prev.content += `\n\n${m.content}`;
    else msgs.push({ role: m.role, content: m.content });
  }
  if (msgs[0]?.role === "assistant") msgs.shift();
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 8192,
    messages: msgs,
    stream: true,
  };
  if (req.system) body.system = req.system;
  if (req.temperature != null) body.temperature = req.temperature;
  return JSON.stringify(body);
}

/* ── Streaming ──────────────────────────────────────────────────────── */

export async function chat(req: ChatRequest): Promise<Response> {
  const base = trimBase(req.provider.baseUrl);
  const anthropic = req.provider.apiStyle === "anthropic";
  const url = anthropic ? `${base}/v1/messages` : `${base}/chat/completions`;
  const upstream = await fetch(url, {
    method: "POST",
    headers: buildHeaders(req.provider, "text/event-stream"),
    body: anthropic ? anthropicBody(req) : openaiBody(req),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((e: Error) => {
    throw new UpstreamError(502, `无法连接到上游：${e.message}`);
  });
  if (!upstream.ok || !upstream.body) throw await readError(upstream);

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const frame = (ev: StreamEvent) => encoder.encode(JSON.stringify(ev) + "\n");

  // Events parsed from the wire but not yet handed to the client.
  let queue: StreamEvent[] = [];
  let buffer = "";
  let finished = false;
  // Usage arrives in pieces (Anthropic: input at start, output at the end), so
  // every "u" event carries the running totals rather than a partial delta.
  let usageInput = 0;
  let usageOutput = 0;

  const consume = (text: string): void => {
    buffer += text;
    for (;;) {
      const nl = buffer.indexOf("\n");
      if (nl < 0) break;
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      const evs = anthropic ? parseAnthropic(line) : parseOpenai(line);
      if (evs) {
        for (const ev of evs) {
          if (ev.t === "u") {
            usageInput = Math.max(usageInput, ev.input);
            usageOutput = Math.max(usageOutput, ev.output);
            queue.push({ t: "u", input: usageInput, output: usageOutput });
          } else {
            queue.push(ev);
          }
        }
      }
    }
  };

  const close = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    finished = true;
    controller.enqueue(frame({ t: "ok" }));
    controller.close();
  };

  const stream = new ReadableStream<Uint8Array>({
    async cancel() {
      finished = true;
      await reader.cancel().catch(() => {});
    },
    async pull(controller) {
      try {
        while (!finished) {
          if (queue.length) {
            controller.enqueue(frame(queue.shift()!));
            return;
          }
          const { done, value } = await reader.read();
          if (done) {
            if (buffer) {
              const rest = buffer;
              buffer = "";
              consume(rest + "\n");
            }
            queue = queue.filter((e) => e.t !== "ok");
            close(controller);
            return;
          }
          consume(decoder.decode(value, { stream: true }));
        }
      } catch (e) {
        finished = true;
        const msg =
          e instanceof UpstreamError
            ? e.message
            : `读取上游响应失败：${e instanceof Error ? e.message : String(e)}`;
        controller.enqueue(frame({ t: "e", message: msg }));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

/* OpenAI chat.completions SSE: "data: {json}" lines, terminated by "[DONE]". */
function parseOpenai(line: string): StreamEvent[] | null {
  if (!line.startsWith("data:")) return null;
  const payload = line.slice(5).trim();
  if (!payload) return null;
  if (payload === "[DONE]") return [{ t: "ok" }];
  let j: any;
  try {
    j = JSON.parse(payload);
  } catch {
    return null;
  }
  if (j?.error) return [{ t: "e", message: String(j.error.message ?? j.error) }];
  const choice = j?.choices?.[0];
  const d = choice?.delta ?? choice?.message ?? {};
  const out: StreamEvent[] = [];
  const text =
    typeof d.content === "string"
      ? d.content
      : Array.isArray(d.content)
        ? d.content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
        : "";
  const reasoning = (["reasoning_content", "reasoning", "thinking_content"] as const)
    .map((k) => d[k])
    .find((v) => typeof v === "string" && v);
  if (typeof reasoning === "string" && reasoning) out.push({ t: "r", v: reasoning });
  if (text) out.push({ t: "d", v: text });
  const u = j?.usage;
  if (u && typeof u.prompt_tokens === "number") {
    out.push({ t: "u", input: u.prompt_tokens, output: u.completion_tokens ?? 0 });
  }
  return out.length ? out : null;
}

/* Anthropic messages SSE: "event: <name>" followed by "data: {json}". */
function parseAnthropic(line: string): StreamEvent[] | null {
  if (!line.startsWith("data:")) return null;
  const payload = line.slice(5).trim();
  if (!payload) return null;
  let j: any;
  try {
    j = JSON.parse(payload);
  } catch {
    return null;
  }
  switch (j?.type) {
    case "content_block_delta": {
      const delta = j.delta ?? {};
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        return [{ t: "d", v: delta.text }];
      }
      if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        return [{ t: "r", v: delta.thinking }];
      }
      return null;
    }
    case "message_start": {
      const input = j?.message?.usage?.input_tokens;
      return typeof input === "number" ? [{ t: "u", input, output: 0 }] : null;
    }
    case "message_delta": {
      const output = j?.usage?.output_tokens;
      return typeof output === "number" ? [{ t: "u", input: 0, output }] : null;
    }
    case "message_stop":
      return [{ t: "ok" }];
    case "error":
      return [{ t: "e", message: String(j.error?.message ?? "上游在流中返回了错误") }];
    case "ping":
      return null;
    default:
      return null;
  }
}
