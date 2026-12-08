// Reusable hub components: plain DOM through Obsidian's element helpers, classes only (no inline styles),
// accessible names on every icon button, keyboard support for the segmented controls.
import { setIcon } from "obsidian";
import type { CatalogGame } from "../backend";
import { locale, t, type MessageKey } from "../i18n";
import { LOCAL_ICONS } from "./assets";
import type { InstallStatus } from "./library-model";

export interface ButtonOpts {
  text?: string;
  icon?: string;
  /** accessible name; required when there is no text */
  label?: string;
  cls?: string;
  cta?: boolean;
  warning?: boolean;
  disabled?: boolean;
  /** may be async; a rejected promise is reported to the console (screens catch their own errors) */
  onClick?: (ev: MouseEvent) => void | Promise<unknown>;
}

export function button(parent: HTMLElement, o: ButtonOpts): HTMLButtonElement {
  const cls = ["og-btn", o.cta ? "mod-cta" : "", o.warning ? "mod-warning" : "", o.icon && !o.text ? "og-icon-btn" : "", o.cls ?? ""]
    .filter(Boolean).join(" ");
  const b = parent.createEl("button", { cls, attr: { type: "button" } });
  if (o.icon) setIcon(b.createSpan({ cls: "og-btn-icon", attr: { "aria-hidden": "true" } }), o.icon);
  if (o.text) b.createSpan({ cls: "og-btn-text", text: o.text });
  if (o.label) { b.setAttribute("aria-label", o.label); b.setAttribute("title", o.label); }
  if (o.disabled) b.disabled = true;
  const onClick = o.onClick;
  if (onClick) {
    b.addEventListener("click", (ev) => {
      Promise.resolve(onClick(ev)).catch((e) => console.warn("[ObsiGama]", e));
    });
  }
  return b;
}

export function iconButton(parent: HTMLElement, icon: string, label: string, onClick: (ev: MouseEvent) => void, cls = ""): HTMLButtonElement {
  return button(parent, { icon, label, onClick, cls });
}

/** Hue class 0–7 from a stable hash of the id: placeholders get distinct colours without inline styles. */
export function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 7) + 1; // og-hue-1 … og-hue-7
}

export function initials(name: string): string {
  const words = (name || "?").trim().split(/\s+/).filter(Boolean);
  const s = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return s.toUpperCase();
}

export type ImageGate = (url: string | null | undefined) => string | null;

function placeholder(parent: HTMLElement, cls: string, name: string, id: string): HTMLElement {
  return parent.createDiv({ cls: `${cls} og-placeholder og-hue-${hueOf(id || name)}`, text: initials(name), attr: { "aria-hidden": "true" } });
}

/** An image through the trust gate; a letter placeholder when there is none or it fails to load. */
export function picture(parent: HTMLElement, url: string | null | undefined, name: string, cls: string, gate: ImageGate, id = name): HTMLElement {
  const safe = gate(url);
  if (!safe) return placeholder(parent, cls, name, id);
  const img = parent.createEl("img", { cls, attr: { src: safe, alt: "", loading: "lazy", decoding: "async" } });
  img.addEventListener("error", () => {
    const ph = createDiv({ cls: `${cls} og-placeholder og-hue-${hueOf(id || name)}`, text: initials(name), attr: { "aria-hidden": "true" } });
    img.replaceWith(ph);
  }, { once: true });
  return img;
}

/** Game art: the bundled icon first (no request), else the server's stored WebP, else a placeholder. */
export function gameArt(parent: HTMLElement, g: Pick<CatalogGame, "id" | "name" | "icon_url">, cls: string, gate: ImageGate): HTMLElement {
  return picture(parent, LOCAL_ICONS[g.id] ?? g.icon_url, g.name, cls, gate, g.id);
}

const STATUS_KEY: Record<InstallStatus, MessageKey> = {
  installed: "status.installed", disabled: "status.disabled", "not-installed": "status.notInstalled",
};

export function statusPill(parent: HTMLElement, status: InstallStatus): HTMLElement {
  const p = parent.createSpan({ cls: `og-pill og-status-${status}` });
  p.createSpan({ cls: "og-dot", attr: { "aria-hidden": "true" } });
  p.createSpan({ text: t(STATUS_KEY[status]) });
  return p;
}

export function pill(parent: HTMLElement, text: string, cls = ""): HTMLElement {
  return parent.createSpan({ cls: `og-pill ${cls}`.trim(), text });
}

export function emptyState(parent: HTMLElement, o: { icon?: string; title: string; body?: string; action?: ButtonOpts }): HTMLElement {
  const box = parent.createDiv({ cls: "og-empty", attr: { role: "status" } });
  if (o.icon) setIcon(box.createDiv({ cls: "og-empty-icon", attr: { "aria-hidden": "true" } }), o.icon);
  box.createDiv({ cls: "og-empty-title", text: o.title });
  if (o.body) box.createDiv({ cls: "og-empty-body", text: o.body });
  if (o.action) button(box, { cta: true, ...o.action });
  return box;
}

export function section(parent: HTMLElement, title: string, action?: { text: string; onClick: () => void }): HTMLElement {
  const s = parent.createEl("section", { cls: "og-section" });
  const head = s.createDiv({ cls: "og-section-head" });
  head.createEl("h2", { cls: "og-section-title", text: title });
  if (action) button(head, { text: action.text, cls: "og-link-btn", onClick: action.onClick });
  return s;
}

export function progressBar(parent: HTMLElement, n: number, total: number): HTMLElement | null {
  if (!total) return null;
  const pct = Math.min(100, Math.max(0, Math.round((n / total) * 100)));
  const wrap = parent.createDiv({
    cls: "og-progress",
    attr: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(n), "aria-label": t("ach.progress", { n, total }) },
  });
  const bar = wrap.createDiv({ cls: "og-progress-bar" });
  bar.style.setProperty("--og-progress", `${pct}%`);
  return wrap;
}

export function statTile(parent: HTMLElement, value: string, label: string, icon?: string): HTMLElement {
  const tile = parent.createDiv({ cls: "og-stat" });
  if (icon) setIcon(tile.createDiv({ cls: "og-stat-icon", attr: { "aria-hidden": "true" } }), icon);
  tile.createDiv({ cls: "og-stat-value", text: value });
  tile.createDiv({ cls: "og-stat-label", text: label });
  return tile;
}

export interface SegmentOption<T extends string> { value: T; label: string; icon?: string; count?: number }

/** Radio-group style segmented control (filters, view mode). Arrow keys move the selection. */
export function segmented<T extends string>(parent: HTMLElement, label: string, opts: SegmentOption<T>[], value: T, onChange: (v: T) => void, cls = ""): HTMLElement {
  const g = parent.createDiv({ cls: `og-segmented ${cls}`.trim(), attr: { role: "radiogroup", "aria-label": label } });
  const btns: HTMLButtonElement[] = [];
  opts.forEach((o, i) => {
    const on = o.value === value;
    const b = g.createEl("button", {
      cls: "og-seg" + (on ? " is-active" : ""),
      attr: { type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", "data-fk": `seg|${label}|${o.value}` },
    });
    if (o.icon) setIcon(b.createSpan({ cls: "og-btn-icon", attr: { "aria-hidden": "true" } }), o.icon);
    if (o.icon && !o.label) b.setAttribute("aria-label", o.value);
    if (o.label) b.createSpan({ text: o.label });
    if (o.count != null) b.createSpan({ cls: "og-seg-count", text: String(o.count) });
    if (o.icon && o.label) { b.setAttribute("title", o.label); }
    b.addEventListener("click", () => onChange(o.value));
    b.addEventListener("keydown", (ev) => {
      const d = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      ev.preventDefault();
      const j = (i + d + opts.length) % opts.length;
      btns[j]?.focus();
      onChange(opts[j].value);
    });
    btns.push(b);
  });
  if (!opts.some((o) => o.value === value) && btns[0]) btns[0].setAttribute("tabindex", "0");
  return g;
}

export function select<T extends string>(parent: HTMLElement, label: string, opts: { value: T; label: string }[], value: T, onChange: (v: T) => void): HTMLSelectElement {
  const wrap = parent.createEl("label", { cls: "og-select" });
  wrap.createSpan({ cls: "og-select-label", text: label });
  const s = wrap.createEl("select", { cls: "dropdown" });
  for (const o of opts) s.createEl("option", { value: o.value, text: o.label });
  s.value = value;
  s.addEventListener("change", () => onChange(s.value as T));
  return s;
}

/** Search box with a debounce; Escape clears it. */
export function searchField(parent: HTMLElement, o: { value: string; placeholder: string; label: string; onInput: (q: string) => void; delayMs?: number }): HTMLInputElement {
  const wrap = parent.createDiv({ cls: "og-search" });
  setIcon(wrap.createSpan({ cls: "og-search-icon", attr: { "aria-hidden": "true" } }), "search");
  const input = wrap.createEl("input", { type: "search", cls: "og-search-input", attr: { placeholder: o.placeholder, "aria-label": o.label, spellcheck: "false" } });
  input.value = o.value;
  let timer: number | null = null;
  const fire = () => { if (timer) window.clearTimeout(timer); timer = null; o.onInput(input.value); };
  input.addEventListener("input", () => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(fire, o.delayMs ?? 120);
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && input.value) { ev.preventDefault(); input.value = ""; fire(); }
    if (ev.key === "Enter") fire();
  });
  return input;
}

export function banner(parent: HTMLElement, kind: "warn" | "info" | "error", text: string, actions: ButtonOpts[] = []): HTMLElement {
  const b = parent.createDiv({ cls: `og-banner og-banner-${kind}`, attr: { role: kind === "error" ? "alert" : "status" } });
  setIcon(b.createSpan({ cls: "og-banner-icon", attr: { "aria-hidden": "true" } }), kind === "info" ? "info" : "alert-triangle");
  b.createSpan({ cls: "og-banner-text", text });
  if (actions.length) {
    const row = b.createDiv({ cls: "og-banner-actions" });
    for (const a of actions) button(row, a);
  }
  return b;
}

/** Placeholder blocks while a screen loads (no layout jump; hidden from screen readers). */
export function skeleton(parent: HTMLElement, n: number, cls = "og-skeleton-tile"): HTMLElement {
  const wrap = parent.createDiv({ cls: "og-skeleton", attr: { "aria-hidden": "true" } });
  for (let i = 0; i < n; i++) wrap.createDiv({ cls });
  return wrap;
}

export function fmtDuration(ms: number): string {
  const m = Math.round((ms || 0) / 60000);
  return m < 60 ? t("time.min", { m }) : t("time.hmin", { h: Math.floor(m / 60), m: m % 60 });
}

export function fmtNumber(n: number): string {
  return new Intl.NumberFormat(locale()).format(n);
}
