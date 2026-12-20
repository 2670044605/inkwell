/**
 * Model capability inference.
 *
 * Vendors expose wildly different metadata, so capabilities are inferred from
 * the model id with a family table, optionally overridden by numbers the
 * vendor itself published (e.g. OpenRouter's `context_length`). The result is
 * always flagged: `published` tells the UI whether it may trust the context
 * window or should show "约 128K".
 */

import type { ModelCapability, ModelInfo } from "./types";

const K = 1000;
const M = 1000 * K;

interface Rule {
  re: RegExp;
  ctx: number;
  out: number;
  /** When true, an explicit marker in the id (e.g. "-32k") wins over the rule. */
  marker?: boolean;
}

const rule = (re: RegExp, ctx: number, out: number, marker = false): Rule => ({ re, ctx, out, marker });

/** Ids that cannot hold a plain text conversation (embeddings, tts, image/video…). */
const NON_CHAT =
  /embed|whisper|tts|speech|transcribe|(^|[^a-z])asr([^a-z]|$)|rerank|moderation|dall-e|gpt-image|image-?gen|flash-image|(^|[\/\-_.])image-?\d|-image$|nano-banana|grok-imagine|qwen-image|(^|[^a-z])sora([^a-z]|$)|(^|[^a-z])veo([^a-z]|$)|imagen|(^|[\/\-_.])flux|sdxl|stable-(diffusion|image|cascade|zero)|kolors|cogview|seedream|seededit|seedance|wanx|(^|[\/\-_.])wan-?2[.\-]|kling|vidu|(^|[\/\-_.])ltx|hailuo|video|(^|[\/\-_.])live-?\d|realtime|computer-use|(^|[\/\-_.])bge|e5-|gte-|m3e|jina-|text2vec|minilm|clip-vit|(^|[\/\-_.])bert|voice|guard|shield|safety|reward|(^|[\/\-_.])ocr([^a-z]|$)/i;

const REASONING =
  /reason|think|(^|[^a-z])qwq([^a-z]|$)|(^|[\/\-_.])r1(?=[\-_.]|$)|(^|[\/\-_.])o[134](?=[\-_.]|$)|gpt-5|gpt-oss|deepseek-(r|v3\.2|v4)|claude-(3[-_]7|opus-[4-9]|sonnet-[4-9]|haiku-[4-9])|glm-(5|4\.5|4\.6|4\.7|z)|kimi-k2\.5|kimi-k3|qwen3(?!.*embed)|minimax-.*m[1-9]|doubao-seed|seed-1[-.]?[6-9]|seed-oss|grok-[3-9]|magistral|nemotron|granite-3\.[3-9]|gemini-(2\.5|[3-9])|gemini-.*thinking|(^|[\/\-_.])step-[35](?=[\-_.]|$)|ernie-.*(x[1-9]|4\.5)|hunyuan-.*t1/i;

const VISION =
  /vision|(^|[\/\-_.])vl(?=[\-_.\d]|$)|gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo-20|gpt-5|claude-(3[-_]?[5-9]|opus|sonnet|haiku|[4-9])|gemini|grok-([2-9].*vision|[4-9])|glm-4v|glm-4\.5v|glm-4\.6v|glm-4\.1v|kimi-k2\.5|kimi-k3|kimi.*vl|qwen.*-vl|qwen-vl|qvq|qwen3[-.][5-9]|step-1o|step-1v|step-1\.5v|pixtral|gemma-3|mistral-medium|mistral-small-3|llama-3\.2-[13]b-vision|llama-3\.2-11b|llama-3\.2-90b|llama-4|phi-4-multimodal|internvl|minimax.*vl|doubao-seed|doubao-1[-.]5-vision|seed-1[-.]?[6-9]|ernie.*(speed|lite|vl)|nv-.*vl|smolvlm|moondream|fuyu|cogvlm|llava/i;

const NO_TOOLS =
  /gpt-3\.5-turbo-0(301|613)|gpt-4-0613|davinci|curie|babbage|(^|[^a-z])ada([^a-z]|$)|(^|[\/\-_.])llama-2|chatglm|glm-4v|glm-4\.5v|glm-4\.1v|abab[5-]|moonshot-v1-8k|o1-preview|o1-mini|gemini-1\.0|(^|[\/\-_.])gemini-pro(?![.\-\w])|gemini-flash-?1(?!\d)|command-r(?![.\-\w]*plus)|doubao-lite|ernie-speed|ernie-lite/i;

/** An explicit window in the id: "…-128k", "…/1m", "gpt-4-32k". */
const MARKER = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*([km])(?![a-z0-9])/i;

const DEFAULT = { ctx: 128 * K, out: 8 * K };

/** First match wins. Keep specific families above their generic fallback. */
const RULES: Rule[] = [
  rule(/gpt-5/, 400 * K, 128 * K),
  rule(/gpt-4\.1/, M, 32 * K),
  rule(/gpt-4o/, 128 * K, 16 * K),
  rule(/(^|[\/\-_.])o3(?=[\-_.]|$)/, 200 * K, 100 * K),
  rule(/(^|[\/\-_.])o[14](?=[\-_.]|$)/, 200 * K, 32 * K),
  rule(/gpt-4-turbo/, 128 * K, 4 * K),
  rule(/gpt-4\.5/, 128 * K, 16 * K),
  rule(/gpt-4/, 8 * K, 8 * K, true),
  rule(/gpt-3\.5/, 16 * K, 4 * K, true),
  rule(/gpt-oss/, 128 * K, 32 * K),
  rule(/claude-(3[-_]7|opus-[4-9]|sonnet-[4-9]|haiku-[4-9])/, 200 * K, 64 * K),
  rule(/claude-3[-_]?5/, 200 * K, 8 * K),
  rule(/claude/, 200 * K, 4 * K),
  rule(/gemini-1\.5-pro/, 2 * M, 8 * K),
  rule(/gemini-(2\.5|[3-9])/, M, 64 * K),
  rule(/gemini/, M, 8 * K),
  rule(/deepseek.*v4/, M, 64 * K),
  rule(/deepseek-r1/, 128 * K, 64 * K),
  rule(/deepseek.*v3/, 128 * K, 32 * K),
  rule(/deepseek/, 128 * K, 8 * K),
  rule(/kimi-k3/, M, 32 * K),
  rule(/kimi-k2/, 256 * K, 32 * K),
  rule(/kimi|moonshot/, 128 * K, 8 * K, true),
  rule(/glm-(5|4\.7|4\.6)/, 200 * K, 96 * K),
  rule(/glm-4\.5v|glm-4\.1v/, 64 * K, 16 * K),
  rule(/glm-4\.5/, 128 * K, 96 * K),
  rule(/glm-4v/, 16 * K, 2 * K),
  rule(/glm-4-long/, M, 4 * K),
  rule(/glm|chatglm/, 128 * K, 8 * K, true),
  rule(/qwen3-max/, 256 * K, 32 * K),
  rule(/qwen3-coder/, M, 64 * K),
  rule(/qwen-long/, 10 * M, 8 * K),
  rule(/qwen-(plus|turbo)/, M, 32 * K),
  rule(/qwen3(?=[\-_.]|$)/, 128 * K, 32 * K, true),
  rule(/qwen-max/, 128 * K, 32 * K),
  rule(/qwq/, 128 * K, 32 * K),
  rule(/qwen/, 128 * K, 8 * K, true),
  rule(/doubao-seed|seed-1[-.]?[5-9]/, 256 * K, 16 * K),
  rule(/doubao/, 256 * K, 4 * K, true),
  rule(/minimax.*m2/, 204 * K, 64 * K),
  rule(/minimax.*m[134-9]/, M, 64 * K),
  rule(/minimax|abab/, 245 * K, 16 * K),
  rule(/ernie.*(4\.5|x[1-9]|[-_.][5-9])/, 128 * K, 8 * K, true),
  rule(/ernie/, 32 * K, 2 * K, true),
  rule(/step-5/, M, 32 * K),
  rule(/step-3/, 256 * K, 32 * K),
  rule(/step-2/, 128 * K, 16 * K),
  rule(/step-1o|step-1v/, 8 * K, 4 * K, true),
  rule(/step/, 32 * K, 4 * K, true),
  rule(/hunyuan-t1/, 96 * K, 32 * K),
  rule(/hunyuan/, 256 * K, 8 * K),
  rule(/baichuan/, 128 * K, 8 * K),
  rule(/yi-1\.5/, 32 * K, 4 * K, true),
  rule(/(^|[\/\-_.])yi[-_]/, 16 * K, 4 * K, true),
  rule(/llama-4/, M, 8 * K),
  // "llama-3.1-70b" is version 3.1 (128K); "llama-3-8b-instruct" is base Llama 3 (8K),
  // where "8b" is the parameter count, not a version.
  rule(/llama-3[._][1-9](?!\d)/, 128 * K, 8 * K),
  rule(/llama-3/, 8 * K, 4 * K),
  rule(/llama/, 4 * K, 4 * K),
  rule(/codestral/, 256 * K, 32 * K),
  rule(/mistral-small-(3[._-][12](?!\d)|24b)/, 32 * K, 8 * K),
  rule(/mistral-(tiny|7b)|mixtral-8x7b/, 32 * K, 4 * K),
  rule(/mixtral-8x22b/, 64 * K, 4 * K),
  rule(/mistral|magistral|devstral|ministral|nemo|pixtral/, 128 * K, 8 * K),
  rule(/grok-4/, 256 * K, 128 * K),
  rule(/grok/, 131 * K, 32 * K),
  rule(/gemma-3-1b|gemma-3n/, 32 * K, 8 * K),
  rule(/gemma-3/, 128 * K, 8 * K),
  rule(/gemma/, 8 * K, 4 * K),
  rule(/phi-4/, 16 * K, 4 * K),
  rule(/phi-3/, 4 * K, 4 * K, true),
  rule(/command/, 128 * K, 4 * K),
  rule(/nemotron/, 128 * K, 4 * K),
  rule(/internlm3/, 256 * K, 8 * K),
  rule(/internlm|internvl/, 32 * K, 4 * K),
  rule(/aquila|spark/, 32 * K, 4 * K),
];

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= M) {
    const v = n / M;
    return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}M`;
  }
  return `${Math.round(n / K)}K`;
}

export function describeModel(id: string, published?: { c?: number; o?: number }): ModelInfo {
  const s = id.trim().toLowerCase();
  const caps: ModelCapability = {
    chat: !NON_CHAT.test(s),
    reasoning: REASONING.test(s),
    vision: VISION.test(s),
    tools: !NO_TOOLS.test(s),
  };
  if (!caps.chat) {
    caps.reasoning = false;
    caps.vision = false;
    caps.tools = false;
  }

  const m = MARKER.exec(s);
  const markerCtx = m ? Math.round(parseFloat(m[1]) * (m[2].toLowerCase() === "m" ? M : K)) : 0;
  const hit = RULES.find((r) => r.re.test(s));
  let ctx = hit ? hit.ctx : DEFAULT.ctx;
  const out = hit ? hit.out : DEFAULT.out;
  if (markerCtx > 0 && (!hit || hit.marker)) ctx = markerCtx;

  // Vendors sometimes send numbers as strings ("70000"); accept both.
  const toNum = (v: unknown): number => {
    const n = typeof v === "string" ? Number(v) : v;
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const pubCtx = toNum(published?.c);
  const pubOut = toNum(published?.o);  const contextWindow = pubCtx || ctx;
  const maxOutput = pubOut || out;

  const tags: string[] = [];
  if (caps.reasoning) tags.push("推理");
  if (caps.vision) tags.push("视觉");
  if (caps.tools) tags.push("工具");
  tags.push(`${pubCtx ? "" : "约 "}${formatTokens(contextWindow)} 上下文`);

  return { id, contextWindow, maxOutput, caps, published: pubCtx > 0, tags };
}

export function tagsText(info: ModelInfo): string {
  return info.caps.chat ? info.tags.join(" · ") : "非对话模型";
}
