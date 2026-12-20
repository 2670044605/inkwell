/**
 * Minimal DOM helpers — enough to build the UI without a framework and
 * without JSX. Elements are created once and updated in place by the
 * renderer, so there is no virtual DOM and no reflow churn.
 */

export type Child = Node | string | null | undefined | false;

export function h<T extends keyof HTMLElementTagNameMap>(
  tag: T,
  attrs: Record<string, string | boolean | null | undefined> = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[T] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "text") el.textContent = String(v);
    else if (k === "html") el.innerHTML = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

export function append(el: ParentNode & Node, children: (Child | Child[])[]): void {
  for (const c of children.flat(4)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Debounce to the next animation frame; trailing call wins. */
export function raf(fn: () => void): () => void {
  let id = 0;
  const run = () => {
    id = 0;
    fn();
  };
  return () => {
    if (!id) id = requestAnimationFrame(run);
  };
}

export function svg(path: string, viewBox = "0 0 24 24"): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  s.setAttribute("viewBox", viewBox);
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.5");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("stroke-linejoin", "round");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", path);
  s.append(p);
  return s;
}
