/**
 * Settings sheet. Built lazily the first time it is opened, then updated
 * in place. Layout follows design-spec §8: groups separated by whitespace,
 * provider picker as a grouped + searchable in-sheet popover rather than a
 * native <select>, model list with capability tags.
 */

import { tagsText } from "../shared/capabilities.ts";
import { presetOf } from "../shared/providers.ts";
import type { ModelInfo, ProviderConfig, ProviderKind } from "../shared/types.ts";
import { h, svg } from "./dom.ts";
import { t } from "./i18n.ts";
import { activeProvider, allModels, emit, modelInfo, newProvider, state, toast, upsertProvider } from "./state.ts";
import { modelPicker } from "./ui-model-picker.ts";
import { providerPicker } from "./ui-provider-picker.ts";
import { defaultableSlider, field, slider } from "./ui-range.ts";
import { setTheme } from "./theme.ts";

let root: HTMLElement | null = null;
let body: HTMLElement | null = null;
let onClose: (() => void) | null = null;
let lastFocus: HTMLElement | null = null;
let search = "";
let picker: "provider" | "model" | null = null;

const closeIcon = () => svg("M6 6l12 12M18 6L6 18");
const chevron = () => svg("M9 6l6 6-6 6", "0 0 24 24");

export function isSettingsOpen(): boolean {
  return state.settingsOpen;
}

export function openSettings(returnFocus?: HTMLElement): void {
  lastFocus = returnFocus ?? (document.activeElement as HTMLElement | null);
  if (!root) root = build();
  state.settingsOpen = true;
  state.menu = null;
  document.body.append(root);
  render();
  // The sheet always opens at its top, never where it was last time.
  body?.scrollTo({ top: 0 });
  // Focus lands on the close button so keyboard users are inside the trap.
  root.querySelector<HTMLElement>(".sheet-close")?.focus();
  emit();
}

export function closeSettings(): void {
  if (!state.settingsOpen) return;
  state.settingsOpen = false;
  picker = null;
  root?.remove();
  lastFocus?.focus?.();
  onClose?.();
  emit();
}

/** Closes the sheet and runs `fn` once the closing animation would have ended. */
export function afterClose(fn: () => void): void {
  onClose = fn;
}

/* ── Build (once) ───────────────────────────────────────────────────── */

function build(): HTMLElement {
  const scrim = h("div", { class: "scrim" });
  scrim.addEventListener("click", closeSettings);

  const sheet = h("aside", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title", tabindex: "-1" });
  const title = h("h2", { id: "sheet-title", text: t("settingsTitle") });
  const closeBtn = h("button", { class: "icon-btn sheet-close", type: "button", "aria-label": t("close"), title: t("close") }, closeIcon());
  closeBtn.addEventListener("click", closeSettings);
  sheet.append(h("header", { class: "sheet-head" }, title, closeBtn));

  body = h("div", { class: "sheet-body" });
  sheet.append(body);

  sheet.append(
    h("footer", { class: "sheet-foot" }, h("p", { style: "margin:0", text: t("privacy") })),
  );

  // Focus trap + Esc handling.
  sheet.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (picker) {
        picker = null;
        render();
      } else {
        closeSettings();
      }
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = [...sheet.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const lastEl = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && document.activeElement === lastEl) {
      e.preventDefault();
      first.focus();
    }
  });

  const wrap = h("div", {}, scrim, sheet);
  return wrap;
}

/* ── Render ─────────────────────────────────────────────────────────── */

function render(): void {
  if (!body) return;
  body.replaceChildren();
  const s = state.settings;

  /* Appearance */
  body.append(
    group(t("sectionAppearance"), seg("theme", [
      ["auto", t("themeAuto")],
      ["light", t("themeLight")],
      ["dark", t("themeDark")],
    ], s.theme, (v) => {
      setTheme(v as "auto" | "light" | "dark");
    })),
  );

  /* Provider */
  const p = activeProvider();
  const providerBtn = h(
    "button",
    { class: "control control-btn", type: "button", "aria-haspopup": "dialog" },
    h("span", { text: p ? p.label : t("provider") }),
    h("span", { class: "chev" }, chevron()),
  );
  providerBtn.addEventListener("click", () => {
    picker = picker === "provider" ? null : "provider";
    search = "";
    render();
  });

  const providerGroup = h("div", { class: "group" });
  providerGroup.append(h("h3", { text: t("sectionModel") }));
  providerGroup.append(field("", providerBtn));
  if (p) {
    providerGroup.append(
      field(t("apiKey"), keyInput(p), h("a", { href: presetOf(p.kind).keyHint || "#", target: "_blank", rel: "noopener", text: t("getKey") })),
      field(t("baseUrl"), urlInput(p)),
      modelBlock(p),
    );
  } else {
    providerGroup.append(h("p", { class: "lead", text: t("leadPick") }));
  }
  if (picker === "provider") {
    providerGroup.append(
      providerPicker({
        query: search,
        active: s.activeProviderId,
        onQuery: (q) => (search = q),
        onPick: (kind) => {
          picker = null;
          selectProvider(kind);
        },
      }),
    );
  }
  body.append(providerGroup);

  /* Conversation */
  const prompt = h("textarea", {
    class: "control",
    rows: "3",
    placeholder: t("systemPromptPlaceholder"),
    value: s.systemPrompt,
  });
  prompt.addEventListener("input", () => {
    s.systemPrompt = prompt.value;
  });
  body.append(
    group(
      t("sectionChat"),
      slider(t("compactAt"), s.compactAt * 100, 50, 95, 5, (v) => `${v}%`, (v) => {
        s.compactAt = v / 100;
        emit();
      }),
      defaultableSlider(t("temperature"), s.temperature, 0, 2, 0.1, (v) => v.toFixed(1), (v) => {
        s.temperature = v;
      }, render),
      field(t("systemPrompt"), prompt),
    ),
  );
}

/** Makes `kind` the active provider, creating its config on first use. */
function selectProvider(kind: ProviderKind): void {
  const s = state.settings;
  if (!s.providers.some((p) => p.id === kind)) upsertProvider(newProvider(kind));
  s.activeProviderId = kind;
  if (!s.providers.find((p) => p.id === kind)!.models.includes(s.activeModel)) s.activeModel = "";
  render();
  emit();
}

/* ── Pieces ────────────────────────────────────────────────────────── */

function group(title: string, ...children: (Node | string | null | undefined | false)[]): HTMLElement {
  return h("section", { class: "group" }, h("h3", { text: title }), ...children);
}

function seg(
  name: string,
  options: [string, string][],
  value: string,
  onPick: (v: string) => void,
): HTMLElement {
  const el = h("div", { class: "seg", role: "group", "aria-label": name });
  for (const [v, label] of options) {
    const b = h("button", { type: "button", "aria-pressed": value === v ? "true" : "false", "data-v": v, text: label });
    b.addEventListener("click", () => {
      onPick(v);
      for (const o of el.querySelectorAll("button")) o.setAttribute("aria-pressed", o === b ? "true" : "false");
    });
    el.append(b);
  }
  return el;
}

function keyInput(p: ProviderConfig): HTMLElement {
  const input = h("input", {
    class: "control",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: t("apiKeyPlaceholder"),
    value: p.apiKey,
  });
  input.addEventListener("input", () => {
    p.apiKey = input.value;
  });
  return input;
}

function urlInput(p: ProviderConfig): HTMLElement {
  const input = h("input", {
    class: "control",
    type: "url",
    inputmode: "url",
    spellcheck: "false",
    placeholder: "https://",
    value: p.baseUrl,
  });
  input.addEventListener("input", () => {
    p.baseUrl = input.value;
  });
  return input;
}

function modelBlock(p: ProviderConfig): HTMLElement {
  const current = state.settings.activeModel;
  const info = current ? modelInfo(p, current) : null;
  const btn = h(
    "button",
    { class: "control control-btn", type: "button", "aria-haspopup": "dialog" },
    h("span", { class: "mono", text: current || t("modelPlaceholder") }),
    h("span", { class: "chev" }, chevron()),
  );
  btn.addEventListener("click", () => {
    picker = "model";
    search = "";
    render();
  });

  const wrap = h("div", { class: "stack" });
  wrap.append(field(t("model"), btn, h("span", { class: "tags-inline", text: info ? tagsText(info) : "" })));

  if (picker === "model") {
    wrap.append(
      modelPicker({
        provider: p,
        query: search,
        selected: current,
        onQuery: (q) => (search = q),
        onPick: (id) => {
          state.settings.activeModel = id;
          picker = null;
          render();
          emit();
        },
      }),
    );
  }

  // Hand-typed model ids: never overwritten by a re-fetch.
  const custom = h("input", { class: "control", type: "text", spellcheck: "false", placeholder: t("customModelPlaceholder") });
  const add = h("button", { class: "btn", type: "button", text: t("customModelAdd") });
  const commit = () => {
    const id = custom.value.trim();
    if (!id) return;
    if (!p.customModels.includes(id)) p.customModels.push(id);
    state.settings.activeModel = id;
    custom.value = "";
    render();
    emit();
  };
  add.addEventListener("click", commit);
  custom.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    }
  });
  wrap.append(field(t("customModel"), h("div", { class: "inline" }, custom, add)));

  // Fetch models — the main call to action once a key is in.
  const fetchBtn = h("button", { class: "btn primary", type: "button", text: p.models.length ? t("refetch") : t("fetchModels") });
  fetchBtn.addEventListener("click", async () => {
    await fetchModels(p, fetchBtn);
  });
  wrap.append(field("", h("div", { class: "inline" }, fetchBtn, statusSpan(p))));
  return wrap;
}

function statusSpan(p: ProviderConfig): HTMLElement {
  const n = allModels(p).length;
  const el = h("span", { class: "hint", text: n ? t("fetched", { n }) : "" });
  return el;
}

let fetching = false;

async function fetchModels(p: ProviderConfig, btn: HTMLElement): Promise<void> {
  if (fetching) return;
  if (!p.baseUrl.trim()) return void toast(t("needsUrl"));
  const preset = presetOf(p.kind);
  if (!p.apiKey.trim() && !(preset.id === "custom")) return void toast(t("needsKey"));
  if (!p.apiKey.trim() && preset.id === "custom") {
    // A custom endpoint may legitimately need no key; ask the server anyway.
  }
  fetching = true;
  btn.setAttribute("disabled", "");
  const prev = btn.textContent;
  btn.textContent = t("fetching");
  try {
    const res = await fetch("/api/models", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: upstream(p) }),
      cache: "no-store",
    });
    const j = (await res.json()) as { models?: ModelInfo[]; error?: string };
    if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
    // Keep every model the vendor lists — non-chat ones are shown dimmed and
    // sorted last, not hidden (design §8).
    p.models = (j.models ?? []).map((m) => m.id);
    p.published = {};
    for (const m of j.models ?? []) {
      if (m.published) p.published[m.id] = { c: m.contextWindow, o: m.maxOutput || undefined };
    }
    if (!state.settings.activeModel && p.models.length) {
      state.settings.activeModel = p.models[0];
    }
    toast(t("fetched", { n: p.models.length }));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  } finally {
    fetching = false;
    btn.removeAttribute("disabled");
    btn.textContent = prev;
    render();
    emit();
  }
}

function upstream(p: ProviderConfig): { baseUrl: string; apiKey: string; apiStyle: "openai" | "anthropic"; headers?: Record<string, string> } {
  return {
    baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
    apiKey: p.apiKey.trim(),
    apiStyle: p.apiStyle,
    headers: p.headers,
  };
}

