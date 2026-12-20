/**
 * Range controls used in the settings sheet. A plain slider always holds a
 * value; a "defaultable" one can also be reset to null (= model default).
 */

import { h } from "./dom.ts";
import { t } from "./i18n.ts";

export function field(label: string, control: Node, ...aside: (Node | string | null | undefined | false)[]): HTMLElement {
  const lab = label
    ? h("label", {}, h("span", { text: label }), ...aside)
    : null;
  return h("div", { class: "field" }, lab, control);
}

function range(label: string, value: number, min: number, max: number, step: number, onInput: (v: number) => void): HTMLInputElement {
  const input = h("input", {
    type: "range",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
    "aria-label": label,
  });
  input.addEventListener("input", () => onInput(Number(input.value)));
  return input;
}

export function slider(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  fmt: (v: number) => string,
  onChange: (v: number) => void,
): HTMLElement {
  const out = h("span", { class: "range-val", text: fmt(value) });
  const input = range(label, value, min, max, step, (v) => {
    out.textContent = fmt(v);
    onChange(v);
  });
  return field(label, h("div", { class: "inline" }, input, out));
}

export function defaultableSlider(
  label: string,
  value: number | null,
  min: number,
  max: number,
  step: number,
  fmt: (v: number) => string,
  onChange: (v: number | null) => void,
  rerender: () => void,
): HTMLElement {
  const isDefault = value == null;
  const out = h("span", { class: "range-val", text: isDefault ? t("resetDefault") : fmt(value) });
  const reset = h("button", { class: "link", type: "button", text: t("resetDefault"), disabled: isDefault });
  reset.addEventListener("click", () => {
    onChange(null);
    rerender();
  });
  // While unset the thumb sits in the middle; the first drag commits a value.
  const input = range(label, value ?? (min + max) / 2, min, max, step, (v) => {
    out.textContent = fmt(v);
    reset.removeAttribute("disabled");
    onChange(v);
  });
  return field(label, h("div", { class: "inline" }, input, out, reset));
}
