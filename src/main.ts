/**
 * 墨井 Inkwell — entry point.
 *
 * One page, one conversation, nothing persisted. The underline starts in
 * the middle of the screen and docks low on the first send; the only chrome
 * is three quiet icons in the top-right corner.
 */

import "./tokens.css";
import "./app.css";

import { h, svg } from "./dom.ts";
import { t } from "./i18n.ts";
import { applyTheme } from "./theme.ts";
import {
  isConfigured,
  state,
  subscribe,
  toast,
} from "./state.ts";
import { compactDue, contextUsage, isBusy, send, stop } from "./chat.ts";
import { ThreadView } from "./ui-thread.ts";
import { closeSettings, openSettings } from "./ui-settings.ts";
import { copyText, download, hasConversation, share, toMarkdown, toText } from "./share.ts";

/* ── Icons (linear, 1.5px) ──────────────────────────────────────────── */

const ICON_EXPORT = "M12 3v12M8 11l4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2";
const ICON_SHARE =
  "M12 3v12M8 7l4-4 4 4M6 13v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6";
const ICON_SETTINGS = "M4 7h10M18 7h2M4 12h2M10 12h10M4 17h8M16 17h4";
const ICON_SEND = "M12 19V5M6 11l6-6 6 6";
const ICON_STOP = "M8 8h8v8H8z";

/* ── DOM ────────────────────────────────────────────────────────────── */

const app = document.getElementById("app")!;

const reader = h("div", { class: "reader", id: "reader" });
const threadView = new ThreadView();
reader.append(threadView.el);

const tagline = h("p", { class: "tagline", text: t("tagline") });

const textbox = h("textarea", {
  class: "textbox",
  rows: "1",
  placeholder: t("placeholderFirst"),
  "aria-label": t("placeholder"),
  spellcheck: "false",
});

const sendBtn = h("button", {
  class: "send is-hidden",
  type: "button",
  "aria-label": t("send"),
  title: t("send"),
}, svg(ICON_SEND));

const stage = h("div", { class: "stage" }, tagline, h("div", { class: "row" }, h("div", { class: "line" }, textbox), sendBtn));

const under = h("div", { class: "under" });
const pill = h("button", { class: "pill", type: "button" });
under.append(pill);
// The status line belongs to the stage: the composer is a one-item grid, and
// a second grid item would break its centring.
stage.append(under);

const composer = h("div", { class: "composer" }, stage);

const readyNote = h("div", { class: "ready", text: t("ready") });
const latestBtn = h("button", { class: "latest", type: "button", text: t("toLatest") });

/* Corner: export · share · settings */
const exportBtn = h("button", {
  class: "icon-btn optional",
  type: "button",
  "aria-label": t("export"),
  title: t("export"),
  "aria-haspopup": "menu",
  "aria-expanded": "false",
}, svg(ICON_EXPORT));

const shareBtn = h("button", {
  class: "icon-btn optional",
  type: "button",
  "aria-label": t("share"),
  title: t("share"),
  "aria-haspopup": "menu",
  "aria-expanded": "false",
}, svg(ICON_SHARE));

const settingsBtn = h("button", {
  class: "icon-btn",
  type: "button",
  "aria-label": t("settings"),
  title: t("settings"),
}, svg(ICON_SETTINGS));

const corner = h("div", { class: "corner" }, exportBtn, shareBtn, settingsBtn);

app.append(corner, reader, composer, readyNote, latestBtn);

/* ── Toast ──────────────────────────────────────────────────────────── */

let toastEl: HTMLElement | null = null;
function renderToast(): void {
  const text = state.toast;
  if (!text) {
    toastEl?.remove();
    toastEl = null;
    return;
  }
  if (!toastEl) {
    toastEl = h("div", { class: "toast", role: "status" });
    document.body.append(toastEl);
  }
  toastEl.textContent = text;
}

/* ── Menus ──────────────────────────────────────────────────────────── */

let menuEl: HTMLElement | null = null;

function closeMenu(): void {
  menuEl?.remove();
  menuEl = null;
  state.menu = null;
  exportBtn.setAttribute("aria-expanded", "false");
  shareBtn.setAttribute("aria-expanded", "false");
}

function openMenu(which: "export" | "share"): void {
  closeMenu();
  const items: [string, () => void][] =
    which === "export"
      ? [
          [t("exportMd"), () => download("md")],
          [t("exportTxt"), () => download("txt")],
          [t("exportJson"), () => download("json")],
        ]
      : [
          [t("shareSystem"), () => void doShare()],
          [t("shareCopyMd"), () => void doCopy(toMarkdown())],
          [t("shareCopyTxt"), () => void doCopy(toText())],
        ];

  menuEl = h("div", { class: "menu", role: "menu" });
  for (const [label, run] of items) {
    const b = h("button", { type: "button", role: "menuitem", text: label });
    b.addEventListener("click", () => {
      closeMenu();
      run();
    });
    menuEl.append(b);
  }
  document.body.append(menuEl);
  const trigger = which === "export" ? exportBtn : shareBtn;
  trigger.setAttribute("aria-expanded", "true");
  state.menu = which;
  menuEl.querySelector("button")?.focus();
}

async function doShare(): Promise<void> {
  const r = await share();
  if (r === "copied") toast(t("copied"));
  else if (r === "unsupported") toast(t("copiedNothing"));
}

async function doCopy(text: string): Promise<void> {
  toast((await copyText(text)) ? t("copied") : t("copiedNothing"));
}

/* ── Composer behaviour ─────────────────────────────────────────────── */

let docked = false;

textbox.addEventListener("input", () => {
  textbox.style.height = "auto";
  textbox.style.height = `${textbox.scrollHeight}px`;
  if (!docked) tagline.classList.add("is-hidden");
  updateSend();
});

textbox.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void submit();
  }
});

sendBtn.addEventListener("click", () => {
  if (isBusy()) {
    stop();
    return;
  }
  void submit();
});

async function submit(): Promise<void> {
  const text = textbox.value.trim();
  if (!text) return;
  if (!isConfigured()) {
    // Quiet nudge, nothing is thrown away — the text stays where it is.
    stage.classList.remove("nudge");
    void stage.offsetWidth;
    stage.classList.add("nudge");
    settingsBtn.classList.add("nudge");
    setTimeout(() => settingsBtn.classList.remove("nudge"), 700);
    return;
  }
  textbox.value = "";
  textbox.style.height = "auto";
  if (!docked) dock();
  await send(text);
}

/**
 * Moves the underline from the centre of the screen down to the dock.
 * The container is already in its final position (the grid switched), so the
 * movement itself is a FLIP: measure, invert with a transform, then release.
 */
function dock(): void {
  const before = stage.getBoundingClientRect();
  docked = true;
  document.body.classList.add("has-thread");
  composer.classList.add("is-bottom");
  const after = stage.getBoundingClientRect();

  const dy = before.top - after.top;
  if (dy === 0) return;
  stage.style.transition = "none";
  stage.style.transform = `translateY(${dy}px)`;
  void stage.offsetWidth;
  stage.style.transition = "transform var(--dur) var(--ease)";
  stage.style.transform = "";
  sendBtn.classList.remove("is-hidden");
  setTimeout(() => {
    sendBtn.classList.remove("is-hidden");
  }, 320);
}

/* ── Scroll behaviour ───────────────────────────────────────────────── */

let stickToBottom = true;

reader.addEventListener("scroll", () => {
  const gap = reader.scrollHeight - reader.scrollTop - reader.clientHeight;
  stickToBottom = gap < 40;
  latestBtn.classList.toggle("show", !stickToBottom);
});

latestBtn.addEventListener("click", () => {
  reader.scrollTo({ top: reader.scrollHeight, behavior: "smooth" });
});

/* ── Status pill ────────────────────────────────────────────────────── */

function renderPill(): void {
  const model = state.settings.activeModel;
  if (!model) {
    pill.textContent = t("notConfigured");
    pill.classList.remove("near", "working");
    pill.querySelector(".meter")?.remove();
    return;
  }
  const usage = contextUsage();
  const pct = Math.min(100, Math.round(usage * 100));
  const near = compactDue();

  pill.classList.toggle("near", near);
  pill.classList.toggle("working", state.compacting);
  pill.replaceChildren(
    h("span", { class: "name", text: model }),
    h("span", { class: "meter" }, h("i", { style: `width:${pct}%` })),
    h("span", { class: "pct", text: state.compacting ? t("compacting") : `${pct}%` }),
  );
  if (near) pill.append(h("span", { class: "warn", text: `· ${t("willCompact")}` }));
}

/* ── Render ─────────────────────────────────────────────────────────── */

let lastStreamingId: string | null = null;

function render(): void {
  const messages = state.thread.messages;
  const streaming = isBusy() ? (messages[messages.length - 1]?.id ?? null) : null;
  threadView.sync(messages, streaming);
  lastStreamingId = streaming;

  const has = hasConversation();
  document.body.classList.toggle("has-thread", has);
  exportBtn.style.visibility = has ? "visible" : "hidden";
  shareBtn.style.visibility = has ? "visible" : "hidden";
  exportBtn.tabIndex = has ? 0 : -1;
  shareBtn.tabIndex = has ? 0 : -1;

  textbox.placeholder = isConfigured() ? t("placeholder") : t("placeholderFirst");
  tagline.classList.toggle("is-hidden", has || textbox.value.length > 0);
  updateSend();
  renderPill();
  renderToast();

  // Keep the newest message in view while streaming.
  if (stickToBottom && streaming && streaming !== lastStreamingId) {
    reader.scrollTop = reader.scrollHeight;
  }
}

function updateSend(): void {
  const empty = !textbox.value.trim();
  const busy = isBusy();
  sendBtn.disabled = empty && !busy;
  sendBtn.classList.toggle("is-stop", busy);
  sendBtn.replaceChildren(svg(busy ? ICON_STOP : ICON_SEND));
  sendBtn.setAttribute("aria-label", busy ? t("stop") : t("send"));
}

subscribe(render);

/* ── Global keys & clicks ───────────────────────────────────────────── */

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (state.menu) {
      closeMenu();
      return;
    }
    if (state.settingsOpen) {
      closeSettings();
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key === ",") {
    e.preventDefault();
    if (state.settingsOpen) closeSettings();
    else openSettings(settingsBtn);
  }
});

document.addEventListener("click", (e) => {
  if (state.menu && !menuEl?.contains(e.target as Node)) {
    const t2 = e.target as Node;
    if (t2 !== exportBtn && t2 !== shareBtn && !exportBtn.contains(t2) && !shareBtn.contains(t2)) {
      closeMenu();
    }
  }
});

exportBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  state.menu === "export" ? closeMenu() : openMenu("export");
});
shareBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  state.menu === "share" ? closeMenu() : openMenu("share");
});
settingsBtn.addEventListener("click", () => {
  closeMenu();
  openSettings(settingsBtn);
});

/* ── Boot ───────────────────────────────────────────────────────────── */

applyTheme();
render();

textbox.focus();
