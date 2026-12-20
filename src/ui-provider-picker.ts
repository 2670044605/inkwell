/**
 * Provider picker — an in-sheet popover. 24 providers would be a wall as a
 * flat list, so they come in two groups (mainland-direct, international)
 * behind a search box, per design-spec §8.
 */

import { PRESETS } from "../shared/providers.ts";
import type { ProviderKind } from "../shared/types.ts";
import { h } from "./dom.ts";
import { t } from "./i18n.ts";

const GROUPS: [key: string, ids: ProviderKind[]][] = [
  [
    "groupDirect",
    ["deepseek", "moonshot", "zhipu", "qwen", "doubao", "minimax", "baidu", "stepfun", "hunyuan", "baichuan", "yi", "siliconflow"],
  ],
  [
    "groupIntl",
    ["openai", "anthropic", "gemini", "openrouter", "groq", "mistral", "xai", "together", "fireworks", "perplexity", "cerebras", "cohere", "custom"],
  ],
];

export function providerPicker(opts: {
  query: string;
  active: string;
  onQuery: (q: string) => void;
  onPick: (kind: ProviderKind) => void;
}): HTMLElement {
  const box = h("div", { class: "picker", role: "dialog", "aria-label": t("provider") });
  const input = h("input", {
    class: "control",
    type: "search",
    placeholder: t("searchProvider"),
    value: opts.query,
  });
  const list = h("div", { class: "picker-list" });
  const redraw = () => list.replaceChildren(...rows(opts.query, opts.active, opts.onPick));
  input.addEventListener("input", () => {
    opts.onQuery(input.value);
    redraw();
  });
  redraw();
  requestAnimationFrame(() => input.focus());
  box.append(input, list);
  return box;
}

function rows(query: string, active: string, onPick: (kind: ProviderKind) => void): HTMLElement[] {
  const q = query.trim().toLowerCase();
  const out: HTMLElement[] = [];
  for (const [group, ids] of GROUPS) {
    const hits = ids
      .map((id) => PRESETS.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .filter((p) => !q || p.label.toLowerCase().includes(q) || p.id.includes(q));
    if (!hits.length) continue;
    out.push(h("div", { class: "picker-head", text: t(group) }));
    for (const p of hits) {
      const b = h(
        "button",
        { type: "button", class: "picker-row", "aria-pressed": active === p.id ? "true" : "false" },
        h("span", { text: p.label }),
        p.cnFriendly ? h("span", { class: "tag", text: t("directCn") }) : null,
      );
      b.addEventListener("click", () => onPick(p.id));
      out.push(b);
    }
  }
  if (!out.length) out.push(h("p", { class: "lead", text: t("noMatch") }));
  return out;
}
