// Obsidian's HTMLElement helpers (createEl, createDiv, empty, setText, toggleClass, …) for jsdom tests and the
// screenshot harness. Only what the hub uses; behaviour follows Obsidian's documented semantics.
/* eslint-disable */
type Info = { cls?: string | string[]; text?: string; attr?: Record<string, string | number | boolean | null>; value?: string; type?: string; placeholder?: string; href?: string; title?: string };

export function installObsidianDom(win: any = globalThis): void {
  const proto = win.HTMLElement.prototype as any;
  if (proto.__obsidianDom) return;
  proto.__obsidianDom = true;
  const doc = win.document as Document;
  function apply(el: HTMLElement, o?: Info | string): HTMLElement {
    if (typeof o === "string") { el.className = o; return el; }
    if (!o) return el;
    if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
    if (o.text != null) el.textContent = String(o.text);
    if (o.attr) for (const [k, v] of Object.entries(o.attr)) if (v !== null && v !== false) el.setAttribute(k, v === true ? "" : String(v));
    if (o.value != null) (el as HTMLInputElement).value = o.value;
    if (o.type) el.setAttribute("type", o.type);
    if (o.placeholder) el.setAttribute("placeholder", o.placeholder);
    if (o.href) el.setAttribute("href", o.href);
    if (o.title) el.setAttribute("title", o.title);
    return el;
  }
  const make = (tag: string, o?: Info | string, parent?: HTMLElement) => {
    const el = apply(doc.createElement(tag), o);
    if (parent) parent.appendChild(el);
    return el;
  };
  proto.createEl = function (tag: string, o?: Info) { return make(tag, o, this); };
  proto.createDiv = function (o?: Info) { return make("div", o, this); };
  proto.createSpan = function (o?: Info) { return make("span", o, this); };
  proto.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
  proto.setText = function (t: string) { this.textContent = t; };
  proto.addClass = function (...c: string[]) { this.classList.add(...c.flatMap((x) => x.split(" ").filter(Boolean))); };
  proto.removeClass = function (...c: string[]) { this.classList.remove(...c); };
  proto.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
  proto.hasClass = function (c: string) { return this.classList.contains(c); };
  proto.toggle = function (on: boolean) { this.hidden = !on; };
  proto.setAttr = function (k: string, v: string) { this.setAttribute(k, v); };
  proto.isShown = function () { return true; };
  win.createEl = (tag: string, o?: Info) => make(tag, o);
  win.createDiv = (o?: Info) => make("div", o);
  win.createSpan = (o?: Info) => make("span", o);
  win.activeDocument = doc;
}
