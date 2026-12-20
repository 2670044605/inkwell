/**
 * Provider presets — the catalog of upstream AI vendors this app can talk to.
 *
 * `baseUrl` is only a default; the user can override it in settings.
 * `apiStyle` picks the wire format. Gemini is reached through Google's own
 * OpenAI-compatible endpoint, so a plain Gemini key works without extra setup.
 */

import type { ApiStyle, ProviderKind, ProviderPreset } from "./types";

const preset = (
  id: ProviderKind,
  label: string,
  baseUrl: string,
  apiStyle: ApiStyle,
  keyHint: string,
  site: string,
  cnFriendly: boolean,
): ProviderPreset => ({ id, label, baseUrl, apiStyle, keyHint, site, cnFriendly });

export const PRESETS: ProviderPreset[] = [
  preset("openai", "OpenAI", "https://api.openai.com/v1", "openai", "https://platform.openai.com/api-keys", "https://platform.openai.com", false),
  preset("anthropic", "Anthropic", "https://api.anthropic.com", "anthropic", "https://console.anthropic.com/settings/keys", "https://console.anthropic.com", false),
  preset("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "openai", "https://aistudio.google.com/apikey", "https://aistudio.google.com", false),
  preset("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "openai", "https://platform.deepseek.com/api_keys", "https://platform.deepseek.com", true),
  preset("moonshot", "Moonshot Kimi", "https://api.moonshot.cn/v1", "openai", "https://platform.moonshot.cn/console/api-keys", "https://platform.moonshot.cn", true),
  preset("zhipu", "智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", "openai", "https://open.bigmodel.cn/usercenter/apikeys", "https://open.bigmodel.cn", true),
  preset("qwen", "通义千问 / 百炼", "https://dashscope.aliyuncs.com/compatible-mode/v1", "openai", "https://bailian.console.aliyun.com/?apiKey=1", "https://bailian.console.aliyun.com", true),
  preset("doubao", "火山方舟", "https://ark.cn-beijing.volces.com/api/v3", "openai", "https://console.volcengine.com/ark", "https://www.volcengine.com/product/ark", true),
  preset("minimax", "MiniMax", "https://api.minimaxi.com/v1", "openai", "https://platform.minimaxi.com/user-center/basic-information/interface-key", "https://platform.minimaxi.com", true),
  preset("baidu", "百度千帆", "https://qianfan.baidubce.com/v2", "openai", "https://console.bce.baidu.com/iam/#/iam/apiuser/list", "https://console.bce.baidu.com/qianfan", true),
  preset("stepfun", "阶跃星辰", "https://api.stepfun.com/v1", "openai", "https://platform.stepfun.com/interface-key", "https://platform.stepfun.com", true),
  preset("hunyuan", "腾讯混元", "https://api.hunyuan.cloud.tencent.com/v1", "openai", "https://console.cloud.tencent.com/cam/capi", "https://cloud.tencent.com/product/hunyuan", true),
  preset("baichuan", "百川", "https://api.baichuan-ai.com/v1", "openai", "https://platform.baichuan-ai.com/console/apikey", "https://platform.baichuan-ai.com", true),
  preset("yi", "零一万物", "https://api.lingyiwanwu.com/v1", "openai", "https://platform.lingyiwanwu.com/apikeys", "https://platform.lingyiwanwu.com", true),
  preset("siliconflow", "硅基流动", "https://api.siliconflow.cn/v1", "openai", "https://cloud.siliconflow.cn/account/ak", "https://cloud.siliconflow.cn", true),
  preset("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "openai", "https://openrouter.ai/keys", "https://openrouter.ai", false),
  preset("groq", "Groq", "https://api.groq.com/openai/v1", "openai", "https://console.groq.com/keys", "https://groq.com", false),
  preset("mistral", "Mistral", "https://api.mistral.ai/v1", "openai", "https://console.mistral.ai/api-keys/", "https://mistral.ai", false),
  preset("xai", "xAI Grok", "https://api.x.ai/v1", "openai", "https://console.x.ai/", "https://x.ai", false),
  preset("together", "Together AI", "https://api.together.xyz/v1", "openai", "https://api.together.ai/settings/api-keys", "https://www.together.ai", false),
  preset("fireworks", "Fireworks", "https://api.fireworks.ai/inference/v1", "openai", "https://fireworks.ai/account/api-keys", "https://fireworks.ai", false),
  preset("perplexity", "Perplexity", "https://api.perplexity.ai", "openai", "https://www.perplexity.ai/settings/apikeys", "https://www.perplexity.ai", false),
  preset("cerebras", "Cerebras", "https://api.cerebras.ai/v1", "openai", "https://cloud.cerebras.ai", "https://cerebras.ai", false),
  preset("cohere", "Cohere", "https://api.cohere.ai/compatibility_ai/v1", "openai", "https://dashboard.cohere.com/api-keys", "https://cohere.com", false),
  preset("custom", "自定义 (OpenAI 兼容)", "", "openai", "", "", false),
];

export function presetOf(kind: ProviderKind): ProviderPreset {
  return PRESETS.find((p) => p.id === kind) ?? PRESETS[PRESETS.length - 1];
}
