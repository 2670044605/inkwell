/**
 * Theme handling. `auto` follows the OS via prefers-color-scheme; the choice
 * itself is held in memory only (nothing is persisted, by product design).
 * The applied scheme is mirrored onto <html data-theme> so CSS variables
 * can switch without any JavaScript style math.
 */

import { emit, state } from "./state.ts";

export type Theme = "auto" | "light" | "dark";

const query = window.matchMedia("(prefers-color-scheme: dark)");

/** Scheme that is actually painted right now. */
export function resolvedTheme(): "light" | "dark" {
  const t = state.settings.theme;
  if (t === "auto") return query.matches ? "dark" : "light";
  return t;
}

export function setTheme(theme: Theme): void {
  state.settings.theme = theme;
  applyTheme();
  emit();
}

export function applyTheme(): void {
  const scheme = resolvedTheme();
  document.documentElement.dataset.theme = scheme;
  document.documentElement.style.colorScheme = scheme;
}

query.addEventListener("change", () => {
  if (state.settings.theme === "auto") applyTheme();
});
