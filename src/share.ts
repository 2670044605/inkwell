/**
 * Export and share. Everything here works on the thread as it is on screen —
 * including messages that were folded into the context summary — so what the
 * user saves is always the complete conversation.
 */

import type { Message } from "../shared/types.ts";
import { state } from "./state.ts";

/** "[HH:MM] 角色" header lines are useful in a file, noise in a share. */
const roleName = (m: Message): string => (m.role === "user" ? "我" : "助手");

const clock = (ts: number): string => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function hasConversation(): boolean {
  return state.thread.messages.some((m) => m.content.trim().length > 0);
}

/* ── Formats ────────────────────────────────────────────────────────── */

export function toMarkdown(messages = state.thread.messages): string {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => (m.role === "user" ? `> ${m.content.replace(/\n/g, "\n> ")}` : m.content.trim()))
    .join("\n\n---\n\n");
}

export function toText(messages = state.thread.messages): string {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => `[${clock(m.createdAt)}] ${roleName(m)}\n${m.content.trim()}`)
    .join("\n\n");
}

export function toJson(messages = state.thread.messages): string {
  const out = {
    format: "inkwell-thread",
    version: 1,
    exportedAt: new Date().toISOString(),
    model: state.settings.activeModel || undefined,
    messages: messages
      .filter((m) => m.content.trim())
      .map((m) => ({
        role: m.role,
        content: m.content,
        at: new Date(m.createdAt).toISOString(),
        ...(m.reasoning ? { reasoning: m.reasoning } : {}),
      })),
  };
  return JSON.stringify(out, null, 2);
}

/* ── Actions ────────────────────────────────────────────────────────── */

/** Triggers a browser download. */
export function download(format: "md" | "txt" | "json"): void {
  const body = format === "md" ? toMarkdown() : format === "txt" ? toText() : toJson();
  const ext = format === "md" ? "md" : format === "txt" ? "txt" : "json";
  const mime = format === "json" ? "application/json" : "text/plain";
  const name = `inkwell-${new Date().toISOString().slice(0, 10)}.${ext}`;
  const url = URL.createObjectURL(new Blob([body], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Clipboard with a fallback for browsers that only know execCommand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** System share sheet; resolves false when the environment has none or the user dismissed it. */
export async function share(): Promise<"shared" | "copied" | "dismissed" | "unsupported"> {
  const text = toMarkdown();
  if (!text) return "dismissed";
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const data: ShareData = { title: "墨井对话", text };
  if (typeof nav.share === "function") {
    try {
      await nav.share(data);
      return "shared";
    } catch (e) {
      // AbortError = the user closed the sheet; anything else is worth a fallback.
      if (e instanceof DOMException && e.name === "AbortError") return "dismissed";
    }
  }
  if (nav.canShare?.(data) === false) return "unsupported";
  // No share sheet (desktop browsers mostly) — put it on the clipboard instead.
  return (await copyText(text)) ? "copied" : "unsupported";
}
