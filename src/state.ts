/**
 * Client state. Everything lives in memory for the lifetime of the page and
 * nowhere else — no localStorage, no cookies, no IndexedDB. The product is
 * single-use and anonymous by design.
 */

import { describeModel } from "../shared/capabilities.ts";
import { presetOf } from "../shared/providers.ts";
import type {
  Message,
  ModelInfo,
  ProviderConfig,
  ProviderKind,
  Settings,
  Thread,
} from "../shared/types.ts";

export type Listener = () => void;

export interface State {
  settings: Settings;
  thread: Thread;
  /** True while an assistant turn is streaming. */
  busy: boolean;
  /** True while a context summary is being written. */
  compacting: boolean;
  /** Settings sheet open. */
  settingsOpen: boolean;
  /** Export / share popover: "export" | "share" | null. */
  menu: "export" | "share" | null;
  /** Transient toast text; null hides it. */
  toast: string | null;
}

export function defaultThread(): Thread {
  return { messages: [], summary: null, ratio: 1, samples: 0, windowHint: 0 };
}

export function defaultSettings(): Settings {
  return {
    theme: "auto",
    providers: [],
    activeProviderId: "",
    activeModel: "",
    compactAt: 0.8,
    temperature: null,
    maxOutput: null,
    systemPrompt: "",
  };
}

const listeners = new Set<Listener>();

export const state: State = {
  settings: defaultSettings(),
  thread: defaultThread(),
  busy: false,
  compacting: false,
  settingsOpen: false,
  menu: null,
  toast: null,
};

/** Re-render subscribers. Batched into one microtask per tick. */
export function emit(): void {
  schedule();
}

let queued = false;
function schedule(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    for (const fn of listeners) fn();
  });
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* ── Providers ──────────────────────────────────────────────────────── */

export function newProvider(kind: ProviderKind): ProviderConfig {
  const p = presetOf(kind);
  return {
    id: kind,
    kind,
    label: p.label,
    baseUrl: p.baseUrl,
    apiKey: "",
    apiStyle: p.apiStyle,
    models: [],
    customModels: [],
    published: {},
  };
}

export function activeProvider(): ProviderConfig | undefined {
  return state.settings.providers.find((p) => p.id === state.settings.activeProviderId);
}

export function providerByKind(kind: ProviderKind): ProviderConfig | undefined {
  return state.settings.providers.find((p) => p.kind === kind);
}

export function upsertProvider(p: ProviderConfig): void {
  const list = state.settings.providers;
  const i = list.findIndex((x) => x.id === p.id);
  if (i >= 0) list[i] = p;
  else list.push(p);
}

/** Every model id the provider offers: fetched first, hand-typed after, deduped. */
export function allModels(p: ProviderConfig): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...p.models, ...p.customModels]) {
    const k = id.trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

export function modelInfo(p: ProviderConfig | undefined, id: string): ModelInfo {
  const published = p?.published?.[id];
  const info = describeModel(id, published);
  if (p) {
    // Remember what the vendor told us, even when the model was hand-typed.
    if (published) p.published[id] = { c: info.contextWindow, o: info.maxOutput || undefined };
  }
  return info;
}

export function activeModelInfo(): ModelInfo | undefined {
  const p = activeProvider();
  const id = state.settings.activeModel;
  if (!p || !id) return undefined;
  return modelInfo(p, id);
}

/** Context window of the active model, narrowed by any real overflow we hit. */
export function contextWindow(): number {
  const info = activeModelInfo();
  if (!info) return 0;
  const hint = state.thread.windowHint;
  // A real overflow proves the window is smaller than the estimate says.
  return hint > 0 && hint < info.contextWindow ? hint : info.contextWindow;
}

export function isConfigured(): boolean {
  return Boolean(activeProvider() && state.settings.activeModel);
}

/* ── Messages ───────────────────────────────────────────────────────── */

let seq = 0;
export const nextId = (): string => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function addMessage(m: Omit<Message, "id" | "createdAt">): Message {
  const msg: Message = { ...m, id: nextId(), createdAt: Date.now() };
  state.thread.messages.push(msg);
  emit();
  return msg;
}

/** Drops the trailing empty assistant placeholder, if there is one. */
export function lastMessage(): Message | undefined {
  return state.thread.messages[state.thread.messages.length - 1];
}

export function clearThread(): void {
  state.thread = defaultThread();
  emit();
}

export function setToast(text: string | null): void {
  state.toast = text;
  emit();
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string): void {
  setToast(text);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setToast(null), 2600);
}

export const SYSTEM_PROMPT =
  "你是一位安静、克制的写作与对话伙伴。回答直接切入正题，不寒暄、不复述问题、" +
  "不使用「当然」「首先」「总之」这类套话。使用 Markdown 时结构要轻：只在真正有助于阅读时用标题和列表，" +
  "代码放进带语言标注的代码块。使用与用户相同的语言回答。";
