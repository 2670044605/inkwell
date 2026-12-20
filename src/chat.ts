/**
 * Conversation engine: sending a turn, reading the NDJSON stream, and
 * compacting the context once it reaches the threshold.
 *
 * Context policy:
 *   • the window is the active model's *full* context window;
 *   • when the next request would pass `compactAt` (default 80%) of it, the
 *     older turns are folded into a running summary first;
 *   • the summary is written by the model currently in use.
 * The folded messages stay on screen and in exports — only what is *sent*
 * upstream shrinks.
 */

import { estimateMessages, isContextOverflow } from "../shared/tokens.ts";
import type { ChatRequest, Message, StreamEvent, UpstreamConfig } from "../shared/types.ts";
import {
  activeProvider,
  addMessage,
  contextWindow,
  emit,
  state,
  SYSTEM_PROMPT,
  toast,
} from "./state.ts";

export class ChatError extends Error {
  overflow: boolean;
  constructor(message: string, overflow = false) {
    super(message);
    this.overflow = overflow;
  }
}

/* ── Token accounting ───────────────────────────────────────────────── */

/** Estimated prompt size (tokens) for sending `messages` under this summary. */
export function promptTokens(
  messages: { content: string }[],
  summaryText: string,
  ratio: number,
): number {
  const system = state.settings.systemPrompt.trim() || SYSTEM_PROMPT;
  return estimateMessages(messages, summaryText + system, ratio);
}

/** How many messages are folded into the running summary. */
const foldPoint = (): number => state.thread.summary?.folded ?? 0;

/** 0..1 — share of the context window the next request would use. */
export function contextUsage(): number {
  const win = contextWindow();
  if (!win) return 0;
  const t = state.thread;
  return promptTokens(t.messages.slice(foldPoint()), t.summary?.text ?? "", t.ratio) / win;
}

/** True when the thread is long enough that folding would actually free space. */
function canFold(): boolean {
  // Keep the last two full turns (4 messages) live; there must be older ones to fold.
  return state.thread.messages.length - foldPoint() > 4;
}

export function compactDue(): boolean {
  const win = contextWindow();
  if (!win || !canFold()) return false;
  const t = state.thread;
  const next = promptTokens(t.messages.slice(foldPoint()), t.summary?.text ?? "", t.ratio);
  // The next request also carries the user's new line; leave room for it and the answer.
  return (next + 512) / win >= state.settings.compactAt;
}

/* ── Building the request ───────────────────────────────────────────── */

export interface Outgoing {
  req: ChatRequest;
}

export function toUpstream(p: {
  baseUrl: string;
  apiKey: string;
  apiStyle: "openai" | "anthropic";
  headers?: Record<string, string>;
}): UpstreamConfig {
  return {
    baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
    apiKey: p.apiKey.trim(),
    apiStyle: p.apiStyle,
    headers: p.headers,
  };
}

const systemText = (): string => state.settings.systemPrompt.trim() || SYSTEM_PROMPT;

/**
 * Everything after the summary's fold point. The summary travels as part of
 * the system prompt so the model still knows what was discussed, without
 * re-reading every old turn.
 */
export function buildOutgoing(): Outgoing {
  const t = state.thread;
  const summary = t.summary?.text ?? "";
  const msgs = t.messages.slice(foldPoint()).filter((m) => m.content.trim());
  const prelude = summary
    ? `\n\n以下是此前对话的摘要（原文已省略，供你参考）：\n\n${summary}`
    : "";
  return {
    req: {
      provider: toUpstream(activeProvider()!),
      model: state.settings.activeModel,
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
      system: systemText() + prelude,
      temperature: state.settings.temperature ?? undefined,
      maxTokens: state.settings.maxOutput ?? undefined,
    },
  };
}

/* ── Stream reading ─────────────────────────────────────────────────── */

/**
 * POSTs `req` and yields StreamEvents as they arrive.
 * Throws ChatError on a non-2xx response or a broken connection.
 */
export async function* stream(
  req: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent, void, void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
    signal,
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    let msg = `请求失败（HTTP ${res.status}）`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j?.error) msg = j.error;
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    throw new ChatError(msg, isContextOverflow(msg));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      for (;;) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev: StreamEvent;
        try {
          ev = JSON.parse(line) as StreamEvent;
        } catch {
          continue;
        }
        yield ev;
        if (ev.t === "ok") return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/* ── Compaction ─────────────────────────────────────────────────────── */

const SUMMARY_PROMPT =
  "请把下面这段对话压缩成一份摘要，供后续对话参考。要求：\n" +
  "1. 保留所有关键信息：用户的意图与偏好、已确认的事实与结论、作出的决定、未解决的问题；\n" +
  "2. 保留具体的名字、数字、代码片段和约定，不要泛化；\n" +
  "3. 用第三人称陈述（「用户想要…」「助手建议…」），按时间或主题分段；\n" +
  "4. 只输出摘要正文，不要前言、不要标题、不要「以下是摘要」之类的话。";

/**
 * Folds everything before the last two turns into a fresh summary, using the
 * active model. Returns false (and leaves the thread untouched) if the
 * summary cannot be produced.
 */
export async function compact(signal: AbortSignal): Promise<boolean> {
  const t = state.thread;
  const keepFrom = t.messages.length - 4;
  if (keepFrom <= foldPoint()) return false;

  const older = t.messages.slice(0, keepFrom);
  const transcript = older
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`)
    .join("\n\n");
  const previous = t.summary?.text
    ? `此前已有的摘要：\n${t.summary.text}\n\n之后新增的对话：\n`
    : "对话内容：\n";
  const messages = [
    { role: "user" as const, content: `${SUMMARY_PROMPT}\n\n${previous}${transcript}` },
  ];

  const req: ChatRequest = {
    provider: toUpstream(activeProvider()!),
    model: state.settings.activeModel,
    messages,
    system: "你是一个精确的对话摘要助手。",
  };

  let text = "";
  for await (const ev of stream(req, signal)) {
    if (ev.t === "d") text += ev.v;
    else if (ev.t === "e") throw new ChatError(`压缩上下文失败：${ev.message}`);
  }
  text = text.trim();
  if (!text) return false;

  state.thread.summary = { text, folded: keepFrom };
  return true;
}

/* ── Sending a turn ─────────────────────────────────────────────────── */

let current: AbortController | null = null;

/** Aborts the turn in flight, if any. */
export function stop(): void {
  current?.abort();
}

/** True while the assistant is streaming or a summary is being written. */
export const isBusy = (): boolean => state.busy;

export async function send(text: string): Promise<void> {
  const content = text.trim();
  const provider = activeProvider();
  if (state.busy || !content || !provider || !state.settings.activeModel) return;

  state.busy = true;
  current = new AbortController();
  const signal = current.signal;

  try {
    addMessage({ role: "user", content });
    emit();

    // 1. Fold older turns first when the next request would cross the threshold.
    if (compactDue()) {
      state.compacting = true;
      emit();
      const ok = await compact(signal);
      state.compacting = false;
      emit();
      if (!ok) toast("上下文压缩未完成，本次直接发送");
    }

    // 2. Ask the model. On a real overflow, learn the true window, fold, retry once.
    let reply: Message;
    try {
      reply = await complete(buildOutgoing(), signal);
    } catch (e) {
      if (!(e instanceof ChatError) || !e.overflow || signal.aborted) throw e;
      state.thread.windowHint = Math.max(1024, Math.floor(contextUsage() * contextWindow()));
      const ok = await compact(signal);
      if (!ok) throw e;
      emit();
      reply = await complete(buildOutgoing(), signal);
    }

    if (reply.inputTokens) calibrate(reply.inputTokens);
  } finally {
    state.busy = false;
    state.compacting = false;
    current = null;
    emit();
  }
}

/** Runs one request to completion, appending the assistant message as it streams. */
async function complete(out: Outgoing, signal: AbortSignal): Promise<Message> {
  const msg = addMessage({
    role: "assistant",
    content: "",
    reasoning: "",
    model: state.settings.activeModel,
  });
  let input = 0;
  let output = 0;
  try {
    for await (const ev of stream(out.req, signal)) {
      if (ev.t === "d") msg.content += ev.v;
      else if (ev.t === "r") msg.reasoning = (msg.reasoning ?? "") + ev.v;
      else if (ev.t === "u") {
        input = ev.input;
        output = ev.output;
      } else if (ev.t === "e") throw new ChatError(ev.message, isContextOverflow(ev.message));
      emit();
    }
  } catch (e) {
    if (signal.aborted) {
      msg.stopped = true;
    } else {
      msg.error = e instanceof Error ? e.message : String(e);
      throw e;
    }
  } finally {
    msg.inputTokens = input;
    msg.outputTokens = output;
    // A turn that produced nothing but an error is noise — drop it.
    if (msg.error && !msg.content && !msg.reasoning) {
      const i = state.thread.messages.indexOf(msg);
      if (i >= 0) state.thread.messages.splice(i, 1);
    }
    emit();
  }
  return msg;
}

/**
 * Learns how far off the estimator is: real prompt tokens / estimated tokens.
 * Averaged over turns so one odd response cannot skew it.
 */
function calibrate(realInput: number): void {
  const t = state.thread;
  if (!realInput) return;
  const estimated = promptTokens(t.messages.slice(foldPoint()), t.summary?.text ?? "", 1);
  if (!estimated) return;
  const r = realInput / estimated;
  if (r < 0.2 || r > 5) return; // implausible — ignore
  t.ratio = t.samples === 0 ? r : (t.ratio * t.samples + r) / (t.samples + 1);
  t.samples += 1;
}
