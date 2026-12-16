// The hub frame: left navigation (full, icon rail, or a top strip in narrow panes), the top bar (back, title,
// refresh, notifications, account menu) and the status banners. Keyboard: arrow keys / Home / End move through the
// navigation (roving tabindex), Escape closes the notification popover.
import { Menu, setIcon } from "obsidian";
import { accountMenu } from "../account-menu";
import { PLATFORM_NAME } from "../brand";
import { t, type MessageKey } from "../i18n";
import { LOGO } from "./assets";
import { banner, button, iconButton } from "./components";
import type { HubCtx } from "./context";
import { NAV_SECTIONS, navKeyTarget, navSectionOf, type LayoutSize, type Section } from "./route";
import { renderBell } from "./screens/notifications";

export const NAV_ICON: Record<Section, string> = {
  home: "home", news: "newspaper", library: "library", catalog: "store", friends: "users", notifications: "bell", profile: "user",
  game: "gamepad-2", auth: "log-in",
};

export const NAV_LABEL: Record<Section, MessageKey> = {
  home: "nav.home", news: "nav.news", library: "nav.library", catalog: "nav.catalog", friends: "nav.friends",
  notifications: "nav.notifications", profile: "nav.profile", game: "nav.game", auth: "nav.signIn",
};

export interface ShellOpts {
  size: LayoutSize;
  collapsed: boolean;
  canGoBack: boolean;
  title: string;
  bell: { open: boolean };
  onBack(): void;
  onRefresh(): void;
  onToggleNav(): void;
  onRedrawBell(): void;
  onAccount(action: "profile" | "switch" | "sign-out"): void;
}

function statusLine(ctx: HubCtx): { key: MessageKey; cls: string } {
  const st = ctx.status();
  if (!st.online) return { key: "status.hubOffline", cls: "is-off" };
  if (st.syncPaused) return { key: "status.syncPaused", cls: "is-warn" };
  if (!st.signedIn) return { key: "status.guest", cls: "is-guest" };
  return { key: "status.online", cls: "is-on" };
}

export function renderNav(parent: HTMLElement, ctx: HubCtx, o: ShellOpts): HTMLElement {
  const horizontal = o.size === "compact";
  const nav = parent.createEl("nav", { cls: "og-nav", attr: { "aria-label": t("nav.label") } });
  const brand = nav.createDiv({ cls: "og-brand" });
  brand.createEl("img", { cls: "og-brand-logo", attr: { src: LOGO, alt: "" } });
  brand.createSpan({ cls: "og-brand-name", text: PLATFORM_NAME });
  if (o.size === "wide") {
    iconButton(brand, o.collapsed ? "panel-left-open" : "panel-left-close", o.collapsed ? t("nav.expand") : t("nav.collapse"), () => o.onToggleNav(), "og-nav-toggle");
  }
  const list = nav.createDiv({ cls: "og-nav-list", attr: { role: "list" } });
  const active = navSectionOf(ctx.route());
  const st = ctx.status();
  const items: HTMLButtonElement[] = [];
  for (const s of NAV_SECTIONS) {
    const on = s === active;
    const b = list.createEl("button", {
      cls: "og-nav-item" + (on ? " is-active" : ""),
      attr: { type: "button", role: "listitem", "data-section": s, "data-fk": "nav|" + s, "aria-label": t(NAV_LABEL[s]), title: t(NAV_LABEL[s]), tabindex: on || (!active && s === "home") ? "0" : "-1" },
    });
    if (on) b.setAttribute("aria-current", "page");
    setIcon(b.createSpan({ cls: "og-nav-icon", attr: { "aria-hidden": "true" } }), NAV_ICON[s]);
    b.createSpan({ cls: "og-nav-label", text: t(NAV_LABEL[s]) });
    if (s === "notifications" && st.signedIn && ctx.notices.unread > 0) {
      b.createSpan({ cls: "og-nav-count", text: ctx.notices.unread > 9 ? "9+" : String(ctx.notices.unread), attr: { "aria-hidden": "true" } });
    }
    b.addEventListener("click", () => ctx.go({ section: s }));
    items.push(b);
  }
  list.addEventListener("keydown", (ev) => {
    const i = items.indexOf(ev.target as HTMLButtonElement);
    if (i < 0) return;
    const j = navKeyTarget(ev.key, i, items.length, horizontal);
    if (j == null) return;
    ev.preventDefault();
    items[i].setAttribute("tabindex", "-1");
    items[j].setAttribute("tabindex", "0");
    items[j].focus();
  });
  const sl = statusLine(ctx);
  const foot = nav.createDiv({ cls: "og-nav-foot" });
  const pillEl = foot.createDiv({ cls: `og-conn ${sl.cls}`, attr: { title: t(sl.key) } });
  pillEl.createSpan({ cls: "og-dot", attr: { "aria-hidden": "true" } });
  pillEl.createSpan({ cls: "og-nav-label", text: t(sl.key) });
  return nav;
}

export function renderTopbar(parent: HTMLElement, ctx: HubCtx, o: ShellOpts): HTMLElement {
  const bar = parent.createEl("header", { cls: "og-topbar" });
  if (o.canGoBack) iconButton(bar, "arrow-left", t("nav.back"), () => o.onBack(), "og-back");
  bar.createEl("h1", { cls: "og-page-title", text: o.title, attr: { tabindex: "-1" } });
  const actions = bar.createDiv({ cls: "og-topbar-actions" });
  const st = ctx.status();
  if (st.online && st.configured) iconButton(actions, "refresh-cw", t("action.refresh"), (ev) => { ev.stopPropagation(); o.onRefresh(); });
  if (st.signedIn) {
    renderBell(actions, ctx, o.bell, () => o.onRedrawBell());
    const b = actions.createEl("button", {
      cls: "og-btn og-account-btn" + (ctx.route().section === "profile" && !ctx.route().profileName ? " is-active" : ""),
      attr: { type: "button", "aria-label": t("account.menu"), title: t("account.menuTitle"), "aria-haspopup": "menu" },
    });
    b.createSpan({ cls: "og-account-avatar", text: (st.username ?? "?").slice(0, 1).toUpperCase(), attr: { "aria-hidden": "true" } });
    b.createSpan({ cls: "og-account-name", text: st.username ? "@" + st.username : t("account.account") });
    setIcon(b.createSpan({ cls: "og-account-caret", attr: { "aria-hidden": "true" } }), "chevron-down");
    b.addEventListener("click", (ev) => { ev.stopPropagation(); openAccountMenu(ev, ctx, o); });
  } else if (st.online && st.configured) {
    button(actions, { text: t("auth.signIn"), icon: "log-in", cta: true, onClick: () => ctx.go({ section: "auth" }) });
  }
  return bar;
}

/** The Stage I account menu (profile, switch account, sign out); every exit goes through backend.signOut(). */
function openAccountMenu(ev: MouseEvent, ctx: HubCtx, o: ShellOpts): void {
  o.bell.open = false;
  o.onRedrawBell();
  const menu = new Menu();
  for (const it of accountMenu(ctx.status().username)) {
    if (it.separatorBefore) menu.addSeparator();
    menu.addItem((mi) => {
      mi.setTitle(it.title);
      if (it.icon) mi.setIcon(it.icon);
      if (it.disabled) mi.setDisabled(true);
      if (it.warning) mi.setWarning(true);
      if (it.id === "profile" || it.id === "switch" || it.id === "sign-out") {
        const id = it.id;
        mi.onClick(() => o.onAccount(id));
      }
    });
  }
  menu.showAtMouseEvent(ev);
}

/** Offline, invalid custom server and paused sync: said plainly, with the one action that fixes it. */
export function renderBanners(parent: HTMLElement, ctx: HubCtx): void {
  const st = ctx.status();
  if (!st.online) {
    banner(parent, "info", t("banner.offline", { brand: PLATFORM_NAME }), [{ text: t("banner.goOnline"), cta: true, onClick: () => void ctx.setOnline(true) }]);
    return;
  }
  if (st.serverProblem) {
    if (st.syncPaused) {
      banner(parent, "warn", `${st.serverProblem} ${t("banner.syncPaused", { brand: PLATFORM_NAME })}`, [
        { text: t("banner.syncBuiltIn"), warning: true, onClick: () => void ctx.confirmFallback() },
        { text: t("action.openSettings"), onClick: () => ctx.openSettings() },
      ]);
    } else {
      banner(parent, "info", `${st.serverProblem} ${t("banner.syncConfirmed")}`, [{ text: t("action.openSettings"), onClick: () => ctx.openSettings() }]);
    }
  }
}
