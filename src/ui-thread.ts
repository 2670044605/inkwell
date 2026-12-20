/**
 * Thread view. Each message owns one DOM node that is updated in place
 * while it streams; markdown is re-parsed at most once per animation frame.
 */

import type { Message } from "../shared/types.ts";
import { h, raf } from "./dom.ts";
import { t } from "./i18n.ts";
import { renderMarkdown } from "./markdown.ts";

export class ThreadView {
  readonly el: HTMLElement;
  private nodes = new Map<string, HTMLElement>();
  /** Scheduled re-render of a streaming message, coalesced per frame. */
  private schedule = new Map<string, () => void>();
  /** The message currently being streamed, if any. */
  streamingId: string | null = null;

  constructor() {
    this.el = h("div", { class: "thread" });
  }

  /** Brings the DOM in line with `messages`. Returns true if anything changed. */
  sync(messages: Message[], streamingId: string | null): boolean {
    this.streamingId = streamingId;
    const alive = new Set<string>();
    let changed = false;
    for (const m of messages) {
      alive.add(m.id);
      let node = this.nodes.get(m.id);
      if (!node) {
        node = this.build(m);
        this.nodes.set(m.id, node);
        this.el.append(node);
        changed = true;
      }
      if (m.role === "assistant") this.scheduleRender(m);
    }
    for (const [id, node] of this.nodes) {
      if (!alive.has(id)) {
        node.remove();
        this.nodes.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  private build(m: Message): HTMLElement {
    const node = h("article", { class: `turn ${m.role}`, "data-id": m.id });
    if (m.role === "user") {
      node.textContent = m.content;
      return node;
    }
    const body = h("div", { class: "md" });
    const tail = h("div", { class: "tail" });
    node.append(body, tail);
    return node;
  }

  private scheduleRender(m: Message): void {
    if (this.schedule.has(m.id)) return;
    const run = raf(() => {
      this.schedule.delete(m.id);
      const node = this.nodes.get(m.id);
      if (node) this.paint(node, m);
    });
    this.schedule.set(m.id, run);
    run();
  }

  private paint(node: HTMLElement, m: Message): void {
    const live = m.id === this.streamingId;
    node.classList.toggle("streaming", live && !m.error);
    const body = node.querySelector<HTMLElement>(".md")!;
    const html = renderMarkdown(m.content);
    if (body.dataset.rev !== html) {
      body.dataset.rev = html;
      body.innerHTML = html;
    }

    const tail = node.querySelector<HTMLElement>(".tail")!;
    const keepOpen = tail.querySelector<HTMLDetailsElement>("thinking")?.open ?? false;
    tail.replaceChildren();
    if (m.reasoning) tail.append(this.thinking(m, live, keepOpen));
    if (m.error) {
      tail.append(
        h(
          "div",
          { class: "error" },
          h("span", { text: m.error }),
          h("button", { type: "button", text: t("retry"), "data-act": "retry" }),
        ),
      );
    } else if (m.stopped && !m.content) {
      tail.append(h("div", { class: "error", text: t("stopped") }));
    }
    if (m.content && !m.error) {
      tail.append(h("button", { type: "button", class: "copy", text: t("copy"), "data-act": "copy" }));
    }
  }

  private thinking(m: Message, live: boolean, open: boolean): HTMLElement {
    const d = h(
      "details",
      { class: "thinking" },
      h("summary", { text: live ? t("thinkingNow") : t("thoughtFor") }),
      h("div", { text: m.reasoning ?? "" }),
    );
    d.open = open;
    return d;
  }
}
