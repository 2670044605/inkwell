/**
 * Model picker — an in-sheet popover with search. Rows show the model id in
 * mono with its capability tags underneath; non-chat models are dimmed and
 * pushed to the end so they are never picked by accident.
 */

import { tagsText } from "../shared/capabilities.ts";
import type { ProviderConfig } from "../shared/types.ts";
import { h } from "./dom.ts";
import { t } from "./i18n.ts";
import { allModels, modelInfo } from "./state.ts";

export function modelPicker(opts: {
  provider: ProviderConfig;
  query: string;
  selected: string;
  onQuery: (q: string) => void;
  onPick: (id: string) => void;
}): HTMLElement {
  const box = h("div", { class: "picker", role: "listbox", "aria-label": t("model") });
  const input = h("input", {
    class: "control",
    type: "search",
    placeholder: t("searchModel"),
    value: opts.query,
  });
  const list = h("div", { class: "picker-list models" });
  const redraw = () => list.replaceChildren(...rows(opts, input.value));
  input.addEventListener("input", () => {
    opts.onQuery(input.value);
    redraw();
  });
  redraw();
  requestAnimationFrame(() => input.focus());
  box.append(input, list);
  return box;
}

function rows(opts: Parameters<typeof modelPicker>[0], query: string): HTMLElement[] {
  const q = query.trim().toLowerCase();
  const all = allModels(opts.provider)
    .map((id) => modelInfo(opts.provider, id))
    .filter((m) => !q || m.id.toLowerCase().includes(q));
  // Chat models first, in the vendor's order; non-chat models last.
  const sorted = [...all.filter((m) => m.caps.chat), ...all.filter((m) => !m.caps.chat)];
  if (!sorted.length) {
    return [h("p", { class: "lead", text: allModels(opts.provider).length ? t("noMatch") : t("noModels") })];
  }
  return sorted.map((m) =>
    row(m.id, tagsText(m), m.caps.chat, m.id === opts.selected, () => opts.onPick(m.id)),
  );
}

function row(id: string, tags: string, chat: boolean, selected: boolean, onPick: () => void): HTMLElement {
  const b = h(
    "button",
    {
      type: "button",
      class: "model-row" + (chat ? "" : " off"),
      role: "option",
      "aria-selected": selected ? "true" : "false",
    },
    h("span", { class: "id", text: id }),
    h("span", { class: "tags", text: tags }),
  );
  if (chat) b.addEventListener("click", onPick);
  else b.setAttribute("disabled", "");
  return b;
}
