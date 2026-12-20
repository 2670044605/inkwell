/**
 * Shared wire types — imported by both the browser client and the Node server.
 * Keep this file free of Node-only and DOM-only APIs.
 */

/* ── Upstream providers ──────────────────────────────────────────────── */

/** Wire protocol spoken to the vendor. Everything else is OpenAI-compatible. */
export type ApiStyle = "openai" | "anthropic";

export type ProviderKind =
  | "openai"
  | "anthropic"
  | "gemini"
  | "deepseek"
  | "moonshot"
  | "zhipu"
  | "qwen"
  | "doubao"
  | "minimax"
  | "baidu"
  | "stepfun"
  | "hunyuan"
  | "baichuan"
  | "yi"
  | "siliconflow"
  | "openrouter"
  | "groq"
  | "mistral"
  | "xai"
  | "together"
  | "fireworks"
  | "perplexity"
  | "cerebras"
  | "cohere"
  | "custom";

export interface ProviderPreset {
  id: ProviderKind;
  /** Display name shown in the settings sheet. */
  label: string;
  /** Default base URL, without a trailing slash. Empty for "custom". */
  baseUrl: string;
  apiStyle: ApiStyle;
  /** Vendor page where the user can create a key. */
  keyHint: string;
  site: string;
  /** Only a UI tag ("可国内直连"). Never hides, blocks or reorders anything by itself. */
  cnFriendly: boolean;
}

/* ── Models ─────────────────────────────────────────────────────────── */

export interface ModelCapability {
  chat: boolean;
  reasoning: boolean;
  vision: boolean;
  tools: boolean;
}

export interface ModelInfo {
  id: string;
  contextWindow: number;
  maxOutput: number;
  caps: ModelCapability;
  /** True when the context window came from the vendor's own metadata. */
  published: boolean;
  /** Human-readable tags, e.g. "推理 · 视觉 · 约 128K". */
  tags: string[];
}

/* ── Requests to our own backend ────────────────────────────────────── */

export type Role = "user" | "assistant";

export interface UpstreamConfig {
  baseUrl: string;
  apiKey: string;
  apiStyle: ApiStyle;
  anthropicVersion?: string;
  /** Extra request headers, for vendors that need one (e.g. a referer). */
  headers?: Record<string, string>;
}

export interface ChatRequest {
  provider: UpstreamConfig;
  model: string;
  messages: { role: Role; content: string }[];
  system?: string;
  /** Omit to use the model default. */
  temperature?: number;
  /** Omit to use the model default. */
  maxTokens?: number;
}

export interface ModelsRequest {
  provider: UpstreamConfig;
}

/** One line of the NDJSON stream returned by POST /api/chat. */
export type StreamEvent =
  | { t: "d"; v: string }
  | { t: "r"; v: string }
  | { t: "u"; input: number; output: number }
  | { t: "e"; message: string; status?: number }
  | { t: "ok" };

/* ── Client state ─────────────────────────────────────────────────────
 * Nothing here is ever written to storage. The page is single-use and
 * anonymous: a refresh starts from an empty thread and no provider.
 */

export interface ProviderConfig {
  /** Same as `kind` — one configuration per provider per page lifetime. */
  id: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  apiKey: string;
  apiStyle: ApiStyle;
  /** Extra request headers, keyed by lowercase header name. */
  headers?: Record<string, string>;
  /** Model ids as returned by the vendor's /models endpoint. */
  models: string[];
  /** Model ids the user typed by hand; a re-fetch never removes them. */
  customModels: string[];
  /** Context/output limits the vendor published, keyed by model id. */
  published: Record<string, { c: number; o?: number }>;
}

export interface Settings {
  theme: "auto" | "light" | "dark";
  providers: ProviderConfig[];
  /** `ProviderKind` of the provider in use; "" before the user picks one. */
  activeProviderId: string;
  activeModel: string;
  /** Compaction threshold, as a fraction of the active model's context window. */
  compactAt: number;
  /** null = model default. */
  temperature: number | null;
  /** null = model default. */
  maxOutput: number | null;
  /** Replaces the built-in prompt when non-empty. */
  systemPrompt: string;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  /** Model that produced an assistant message. */
  model?: string;
  /** Reasoning the model exposed before its answer. */
  reasoning?: string;
  /** Set when the turn ended in an error; `content` may hold a partial answer. */
  error?: string;
  /** Set when the user stopped the turn early. */
  stopped?: boolean;
  inputTokens?: number;
  outputTokens?: number;
}

export interface Thread {
  messages: Message[];
  /** Running summary of `messages[0 .. folded)`. The messages themselves are kept. */
  summary: { text: string; folded: number } | null;
  /** Calibration: real prompt tokens / estimated tokens (running average). */
  ratio: number;
  /** How many responses have calibrated `ratio`. */
  samples: number;
  /** Upper bound learned from a real overflow; 0 while unknown. */
  windowHint: number;
}
