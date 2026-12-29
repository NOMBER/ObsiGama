// A minimal stand-in for the "obsidian" module (types-only on npm) for jsdom tests and the screenshot harness.
/* eslint-disable */
export const notices: string[] = [];

export function setIcon(el: HTMLElement, name: string): void {
  const icons = (globalThis as any).__ogIcons as Record<string, string> | undefined;
  el.setAttribute("data-icon", name);
  if (icons?.[name]) el.innerHTML = icons[name];
}

export function getLanguage(): string { return (globalThis as any).__ogLang ?? "en"; }

export function requireApiVersion(): boolean { return true; }

export class Notice {
  constructor(public message: string) { notices.push(message); }
}

export class Menu {
  static last: Menu | null = null;
  items: { title: string; disabled?: boolean; warning?: boolean; click?: () => void }[] = [];
  addItem(cb: (mi: any) => void): this {
    const it: any = {};
    const mi = {
      setTitle: (t: string) => { it.title = t; return mi; },
      setIcon: () => mi,
      setDisabled: (d: boolean) => { it.disabled = d; return mi; },
      setWarning: (w: boolean) => { it.warning = w; return mi; },
      onClick: (f: () => void) => { it.click = f; return mi; },
    };
    cb(mi);
    this.items.push(it);
    return this;
  }
  addSeparator(): this { return this; }
  showAtMouseEvent(): void { Menu.last = this; }
}

export class ItemView {
  app: any;
  containerEl: HTMLElement;
  contentEl: HTMLElement;
  constructor(public leaf: any) {
    this.app = leaf?.app ?? {};
    this.containerEl = document.createElement("div");
    this.contentEl = this.containerEl.createDiv({ cls: "view-content" });
  }
  registerDomEvent(el: EventTarget, ev: string, cb: any): void { el.addEventListener(ev, cb); }
  registerInterval(id: number): number { return id; }
}

export class Modal { constructor(public app: any) {} open(): void {} close(): void {} }
export class Setting {}
export class PluginSettingTab {}
export class Plugin {}
export function requestUrl(): never { throw new Error("network used"); }
