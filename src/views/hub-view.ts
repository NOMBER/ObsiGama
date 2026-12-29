// The ObsiGama hub view: wires the shell, the router, the data layer and the screens (src/ui/). Rendering lives in
// src/ui/screens/*, data loading in src/ui/data.ts, UI state in src/ui/route.ts and src/ui/prefs*.ts.
// Account isolation: every backend status change that changes the account or the server re-scopes the cache,
// wipes the auth form, resets the route and the back stack, and bumps the render sequence (stale renders stop).
import { leaderboardUi } from "../ui/leaderboard";
import { renderNews, resetNewsUi } from "../ui/screens/news";
import { ItemView, Notice, type WorkspaceLeaf } from "obsidian";
import { HUB_VIEW_TYPE, PLATFORM_NAME, RIBBON_ICON } from "../brand";
import type { CatalogGame } from "../backend";
import type { GameSyncHandle } from "@obsigama/sdk";
import { AuthForm } from "../auth-form";
import { signedOutNotice } from "../account-menu";
import { trustedImageUrl } from "../image-trust";
import { isStale } from "../session-epoch";
import { pluginState } from "../plugin-host";
import { setLanguage, t } from "../i18n";
import { obsidianLanguage } from "./time";
import { serverId } from "../server";
import { banner, emptyState, skeleton } from "../ui/components";
import type { HubCtx, NoticeState } from "../ui/context";
import { HubData } from "../ui/data";
import { enableGame, installGame, playGame } from "../ui/game-actions";
import { prefsScope } from "../ui/prefs";
import { HOME, layoutFor, needsAccount, routeAfterAccountChange, Router, type LayoutSize, type Route } from "../ui/route";
import { applyTheme } from "../ui/theme";
import { NAV_LABEL, renderBanners, renderNav, renderTopbar } from "../ui/shell";
import { renderAuth } from "../ui/screens/auth";
import { catalogUi, renderCatalog } from "../ui/screens/catalog";
import { renderDashboard } from "../ui/screens/dashboard";
import { renderFriends } from "../ui/screens/friends";
import { renderGame, reviewScopeUi } from "../ui/screens/game";
import { libraryUi, renderLibrary } from "../ui/screens/library";
import { renderBell, renderNotifications } from "../ui/screens/notifications";
import { renderProfile } from "../ui/screens/profile";
import type SPlugin from "../main";

const NOTICE_POLL_MS = 180_000;
/** a render (navigation) refreshes notifications at most this often */
const NOTICE_MIN_GAP_MS = 60_000;

export class HubView extends ItemView {
  private router = new Router();
  private data: HubData;
  private renderSeq = 0;
  /** route of the last render without the game tab: a re-render of the same page keeps its scroll position */
  private lastPageKey = "";
  private unsub: (() => void) | null = null;
  private lastAuthKey = "";
  private notices: NoticeState = { items: [], unread: 0, at: 0 };
  private bell = { open: false };
  private size: LayoutSize = "wide";
  private resize: ResizeObserver | null = null;
  private focusTitle = false;
  /** the sign-in form is on screen (the auth page, or an account page while signed out) */
  private authShown = false;
  /** the sign-in / create-account form; wiped on every account change and when the hub closes */
  private form = new AuthForm();
  private ctx: HubCtx;

  constructor(leaf: WorkspaceLeaf, private plugin: SPlugin) {
    super(leaf);
    this.data = new HubData(plugin.backend, plugin.offline);
    this.ctx = this.makeCtx();
  }

  getViewType(): string { return HUB_VIEW_TYPE; }
  getDisplayText(): string { return PLATFORM_NAME; }
  getIcon(): string { return RIBBON_ICON; }

  private scopeKey(): string {
    const st = this.plugin.backend.status();
    return prefsScope(serverId(this.plugin.backend.serverInfo().url), st.accountKey);
  }

  private makeCtx(): HubCtx {
    const p = this.plugin;
    const notify = (m: string, ms?: number) => { new Notice(m, ms); };
    return {
      backend: p.backend,
      data: this.data,
      prefs: p.prefs,
      offline: p.offline,
      status: () => p.backend.status(),
      scopeKey: () => this.scopeKey(),
      route: () => this.router.current,
      go: (r: Route) => this.go(r),
      rerender: () => void this.render(),
      setTitle: (title: string) => { const h = this.contentEl.querySelector(".og-page-title"); if (h) h.textContent = title; },
      alive: () => true, // replaced per render
      pluginState: (id) => pluginState(this.app, id),
      isLinked: (id) => p.api.isLinked(id),
      play: (g: CatalogGame) => { if (playGame(this.app, g, notify)) p.prefs.touchRecent(this.scopeKey(), g.id); },
      install: (g) => installGame(g),
      enable: (g) => enableGame(this.app, g, notify),
      image: (url) => this.safeImage(url),
      notify,
      openSettings: () => p.openSettings(),
      openGameSettings: (pid: string) => {
        const st = pluginState(this.app, pid);
        if (!st.installed) { notify(t("lib.settingsMissing")); return; }
        if (!st.enabled) { notify(t("lib.settingsDisabled")); return; }
        const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void; pluginTabs?: { id?: string }[] } }).setting;
        if (!setting?.open || !setting.openTabById) { notify(t("lib.settingsNoTab")); return; }
        if (Array.isArray(setting.pluginTabs) && !setting.pluginTabs.some((tab) => tab?.id === pid)) {
          notify(t("lib.settingsNoTab"));
          return;
        }
        setting.open();
        setting.openTabById(pid);
      },
      gameSync: (pid: string) => (p.api as { gameSync?: { get(id: string): GameSyncHandle | null } }).gameSync?.get(pid) ?? null,
      setOnline: (on) => p.setOnline(on),
      confirmFallback: () => p.confirmFallback(),
      notices: this.notices,
      refreshNotices: () => this.refreshNotifications(),
      signOut: (then) => this.signOutThen(then === "sign-in"),
    };
  }

  async onOpen(): Promise<void> {
    setLanguage(this.plugin.settings.language, obsidianLanguage());
    this.unsub = this.plugin.backend.onChange(() => {
      const s = this.plugin.backend.status();
      const key = `${s.online}|${s.configured}|${s.accountKey}|${s.username}|${s.serverProblem}|${s.syncPaused}|${this.plugin.backend.supports("levels")}`;
      if (key === this.lastAuthKey) return;
      this.lastAuthKey = key;
      this.data.scope();
      // nothing of the previous account stays on screen, in the back stack or in the form (a typed password included)
      if (this.form.sync(s.accountKey)) {
        this.router.reset(routeAfterAccountChange(this.router.current, s.signedIn));
        libraryUi.search = "";
        catalogUi.search = "";
        leaderboardUi.clear();
        resetNewsUi();
        reviewScopeUi.friends = false;
      }
      this.notices.items = [];
      this.notices.unread = 0;
      this.notices.at = 0;
      this.bell.open = false;
      if (s.signedIn && this.router.current.section === "auth") this.router.replace(HOME);
      void this.render();
    });
    this.registerDomEvent(activeDocument, "click", () => {
      if (this.bell.open) { this.bell.open = false; this.redrawChrome(); }
    });
    // poll only while the hub is visible and Obsidian has focus; catch up when the window gets focus again
    this.registerInterval(window.setInterval(() => {
      if (this.isVisible()) void this.refreshNotifications();
    }, NOTICE_POLL_MS));
    this.registerDomEvent(window, "focus", () => {
      if (this.isVisible() && Date.now() - this.notices.at > NOTICE_MIN_GAP_MS) void this.refreshNotifications();
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect.width ?? 0;
        const next = layoutFor(w);
        if (next !== this.size) { this.size = next; this.applyLayout(); }
      });
      this.resize.observe(this.contentEl);
    }
    this.form.sync(this.plugin.backend.status().accountKey);
    this.data.scope();
    await Promise.all([this.plugin.offline.load(), this.plugin.prefs.load()]);
    // 1.2.0 kept favourites and launches device-wide; they move once into the account that is active now
    if (this.plugin.prefs.importLegacy(this.scopeKey(), { favourites: this.plugin.offline.data.favourites, recent: this.plugin.offline.data.recent })) {
      this.plugin.offline.clearLegacy();
    }
    await this.render();
  }

  async onClose(): Promise<void> {
    this.unsub?.();
    this.resize?.disconnect();
    this.form.reset();
    libraryUi.search = "";
    catalogUi.search = "";
  }

  /** Settings (theme, language) changed. */
  refresh(): void {
    setLanguage(this.plugin.settings.language, obsidianLanguage());
    void this.render();
  }

  /** Called after a game plugin successfully submits new events: invalidate cached profile/stats and redraw if visible. */
  onGameSynced(): void {
    for (const pfx of ["profile:", "levels:", "game-ach:", "lb:", "library-ids", "feed:"]) this.data.invalidate(pfx);
    if (this.containerEl.isShown()) void this.render();
  }

  private go(r: Route): void {
    if (this.authShown) this.form.clearSecret(); // leaving the form (also shown in place of account pages): the password does not wait there
    // sub-tabs of the same game do not add history entries
    const cur = this.router.current;
    if (cur.section === "game" && r.section === "game" && cur.gameId === r.gameId) this.router.replace(r);
    else this.router.go(r);
    this.bell.open = false;
    this.focusTitle = true;
    void this.render();
  }

  private isVisible(): boolean {
    return this.containerEl.isShown() && activeDocument.hasFocus();
  }

  private applyLayout(): void {
    const root = this.contentEl;
    for (const s of ["wide", "medium", "compact"] as const) root.toggleClass(`og-size-${s}`, s === this.size);
    root.toggleClass("og-nav-collapsed", this.plugin.prefs.device.navCollapsed && this.size === "wide");
  }

  private title(r: Route): string {
    if (r.section === "profile" && r.profileName) return "@" + r.profileName;
    return t(NAV_LABEL[r.section]);
  }

  async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const ctx: HubCtx = { ...this.ctx, alive: () => seq === this.renderSeq };
    const root = this.contentEl;
    // a re-render of the same page (filter, Load more, a saved form) keeps the scroll position and the focused control
    const pageKey = JSON.stringify({ ...this.router.current, gameTab: undefined });
    const samePage = pageKey === this.lastPageKey;
    this.lastPageKey = pageKey;
    const keepScroll = samePage ? root.querySelector<HTMLElement>(".og-content")?.scrollTop ?? 0 : 0;
    const active = activeDocument.activeElement;
    const focusKey = active && root.contains(active) ? active.closest("[data-fk]")?.getAttribute("data-fk") ?? null : null;
    root.empty();
    root.addClass("s-hub");
    root.addClass("og-hub");
    applyTheme(root, this.plugin.settings.theme);
    this.applyLayout();
    const st = this.plugin.backend.status();
    const route = this.router.current;

    const app = root.createDiv({ cls: "og-app" });
    const opts = {
      size: this.size,
      collapsed: this.plugin.prefs.device.navCollapsed,
      canGoBack: this.router.canGoBack() && (route.section === "game" || (route.section === "profile" && !!route.profileName)),
      title: this.title(route),
      bell: this.bell,
      onBack: () => { this.router.back(); this.focusTitle = true; void this.render(); },
      onRefresh: () => { this.data.invalidate(); this.notices.at = 0; void this.render(); },
      onToggleNav: () => { this.plugin.prefs.setDevice({ navCollapsed: !this.plugin.prefs.device.navCollapsed }); void this.render(); },
      onRedrawBell: () => this.redrawChrome(),
      onAccount: (a: "profile" | "switch" | "sign-out") => {
        if (a === "profile") this.go({ section: "profile" });
        else void this.signOutThen(a === "switch");
      },
    };
    renderNav(app, ctx, opts);
    const main = app.createDiv({ cls: "og-main" });
    renderTopbar(main, ctx, opts);
    const scroller = main.createEl("main", { cls: "og-content", attr: { "aria-live": "off" } });
    // one page column for every screen: width and centring live here only, so no block's own margin can shift it
    const content = scroller.createDiv({ cls: "og-page" });
    renderBanners(content, ctx);
    if (this.focusTitle) {
      this.focusTitle = false;
      main.querySelector<HTMLElement>(".og-page-title")?.focus({ preventScroll: true });
    }

    if (st.online && !st.configured) {
      emptyState(content, {
        icon: "server-off", title: t("hub.noServer", { brand: PLATFORM_NAME }),
        action: { text: t("action.openSettings"), onClick: () => this.plugin.openSettings() },
      });
      return;
    }
    const canAuth = st.online && st.configured;
    this.authShown = false;
    if (route.section === "auth" || (needsAccount(route) && !st.signedIn)) {
      if (canAuth) { renderAuth(content, ctx, this.form); this.authShown = true; }
      else emptyState(content, { icon: "wifi-off", title: t("hub.needOnline") });
      return;
    }
    if (st.signedIn && Date.now() - this.notices.at > NOTICE_MIN_GAP_MS) void this.refreshNotifications();

    const loading = skeleton(content, route.section === "home" || route.section === "library" || route.section === "catalog" ? 6 : 3);
    try {
      switch (route.section) {
        case "home": await renderDashboard(content, ctx); break;
        case "news": await renderNews(content, ctx); break;
        case "library": await renderLibrary(content, ctx); break;
        case "catalog": await renderCatalog(content, ctx); break;
        case "friends": await renderFriends(content, ctx); break;
        case "notifications": await renderNotifications(content, ctx); break;
        case "game": await renderGame(content, ctx); break;
        case "profile": await renderProfile(content, ctx); break;
      }
    } catch (e) {
      if (!ctx.alive() || isStale(e)) return; // a newer render for the new account is on its way
      banner(content, "error", t("hub.loadFailed", { msg: (e as Error)?.message ?? String(e) }), [
        { text: t("action.retry"), onClick: () => { this.data.invalidate(); void this.render(); } },
        ...(route.section !== "home" ? [{ text: t("nav.home"), onClick: () => this.go(HOME) }] : []),
      ]);
    } finally {
      loading.remove();
      if (ctx.alive()) this.restoreView(scroller, keepScroll, focusKey);
    }
  }

  private restoreView(scroller: HTMLElement, scrollTop: number, focusKey: string | null): void {
    if (scrollTop) scroller.scrollTop = scrollTop;
    if (!focusKey) return;
    const el = Array.from(this.contentEl.querySelectorAll<HTMLElement>("[data-fk]")).find((e) => e.getAttribute("data-fk") === focusKey);
    if (el && activeDocument.activeElement !== el && !this.contentEl.contains(activeDocument.activeElement === activeDocument.body ? null : activeDocument.activeElement)) el.focus({ preventScroll: true });
  }

  /** The bell (popover, unread count) and the nav badge, without re-rendering the page. */
  private redrawChrome(): void {
    const bell = this.contentEl.querySelector(".og-bell");
    const parent = bell?.parentElement;
    if (bell && parent) {
      const tmp = createDiv();
      renderBell(tmp, { ...this.ctx, alive: () => true }, this.bell, () => this.redrawChrome());
      const node = tmp.firstElementChild;
      if (node) parent.replaceChild(node, bell);
    }
    const item = this.contentEl.querySelector(".og-nav-item[data-section=\"notifications\"]");
    if (item) {
      item.querySelector(".og-nav-count")?.remove();
      const n = this.notices.unread;
      if (n > 0) (item as HTMLElement).createSpan({ cls: "og-nav-count", text: n > 9 ? "9+" : String(n), attr: { "aria-hidden": "true" } });
    }
  }

  /** The one sign-out path of the hub: backend.signOut(); the status change it emits clears the screen and the form. */
  private async signOutThen(openSignIn: boolean): Promise<void> {
    try {
      await this.plugin.backend.signOut();
    } catch (e) {
      new Notice(t("account.signOutFailed", { msg: (e as Error)?.message ?? String(e) }));
      return;
    }
    if (openSignIn) this.go({ section: "auth" });
    else new Notice(signedOutNotice(), 8000);
  }

  private async refreshNotifications(): Promise<void> {
    const st = this.plugin.backend.status();
    if (!st.online || !st.configured || !st.signedIn) {
      this.notices.items = [];
      this.notices.unread = 0;
      this.redrawChrome();
      return;
    }
    this.notices.at = Date.now();
    const at = this.plugin.backend.epoch.current;
    try {
      const { items, unread } = await this.plugin.backend.notificationSummary(20);
      if (at !== this.plugin.backend.epoch.current) return; // answer for the previous account
      this.notices.items = items;
      this.notices.unread = unread;
      this.redrawChrome();
    } catch {
      /* keep the last list; polling should stay quiet */
    }
  }

  /** Only the server's own public storage or bundled images; nothing from the network while offline. */
  private safeImage(url: string | null | undefined): string | null {
    const st = this.plugin.backend.status();
    const safe = trustedImageUrl(url, this.plugin.backend.serverInfo().url);
    if (!safe) return null;
    return safe.startsWith("data:") || st.online ? safe : null;
  }
}
