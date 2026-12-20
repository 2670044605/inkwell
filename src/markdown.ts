/**
 * Markdown → safe HTML. `marked` parses, DOMPurify sanitises.
 *
 * Rendering happens incrementally during streaming: the message body is
 * re-rendered on a rAF throttle, and an unfinished code fence or bold mark
 * is tolerated by marked's lenient parser, so text appears without flicker.
 */

import DOMPurify from "dompurify";
import { marked } from "marked";

marked.use({
  gfm: true,
  breaks: true,
});

const purify = DOMPurify();

purify.addHook("afterSanitizeAttributes", (node) => {
  // Links open in their own tab, never leak the opener, and get a rel.
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer nofollow");
  }
  // No element may smuggle in inline event handlers or style overrides.
  for (const attr of [...node.attributes]) {
    if (/^on/i.test(attr.name) || attr.name === "style") node.removeAttribute(attr.name);
  }
});

/** Renders markdown to sanitised HTML. Always returns a string. */
export function renderMarkdown(src: string): string {
  if (!src) return "";
  try {
    const html = marked.parse(src, { async: false }) as string;
    return purify.sanitize(html, {
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
      FORBID_TAGS: ["style", "form", "input", "button", "iframe", "object", "embed"],
      FORBID_ATTR: ["style"],
    });
  } catch {
    return escapeHtml(src);
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Plain-text version of a message, used for copy and share. */
export function markdownToText(src: string): string {
  const div = document.createElement("div");
  div.innerHTML = renderMarkdown(src);
  return div.textContent ?? "";
}
