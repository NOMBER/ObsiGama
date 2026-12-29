// What every screen gets from the hub view. Screens render from this and never reach into the view, so they can be
// rendered in tests (jsdom) and in the screenshot harness with a fake context.
import type { Backend, BackendStatus, CatalogGame } from "../backend";
import type { OfflineStore } from "../offline-store";
import type { PluginInstallState } from "../plugin-host";
import type { ImageGate } from "./components";
import type { HubData } from "./data";
import type { PrefsStore } from "./prefs-store";
import type { Route } from "./route";

export interface HubCtx {
  backend: Backend;
  data: HubData;
  prefs: PrefsStore;
  offline: Pick<OfflineStore, "data" | "load" | "readProgress">;
  status(): BackendStatus;
  /** prefs scope of the current account (or the server's guest scope) */
  scopeKey(): string;
  route(): Route;
  go(r: Route): void;
  /** the top bar title once the page knows it (a game's name) */
  setTitle(title: string): void;
  /** same route, new render (after a change) */
  rerender(): void;
  /** false once a newer render started (account switch, navigation): stop touching the DOM */
  alive(): boolean;
  pluginState(pluginId: string): PluginInstallState;
  isLinked(gameId: string): boolean;
  play(g: CatalogGame): void;
  install(g: CatalogGame): void;
  enable(g: CatalogGame): Promise<void>;
  image: ImageGate;
  notify(msg: string, ms?: number): void;
  openSettings(): void;
  /** a game's own settings tab (its plugin id) */
  openGameSettings(pluginId: string): void;
  /** feature game-sync: the handle a running game's SDK registered, or null */
  gameSync(pluginId: string): import("@obsigama/sdk").GameSyncHandle | null;
  setOnline(on: boolean): Promise<void>;
  confirmFallback(): Promise<void>;
  /** notifications (bell + page) */
  notices: NoticeState;
  refreshNotices(): Promise<void>;
  signOut(then: "notice" | "sign-in"): Promise<void>;
}

export interface NoticeState {
  items: import("../backend").NoticeRow[];
  unread: number;
  at: number;
}
