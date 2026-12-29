// Library "Sync now" for one game (IV-A.6 G). Works only through the narrow game-sync handle a game's SDK client
// (0.2.3+) registers with the hub: the hub learns the game's sync state and can run the game's own "Sync now"; it never
// touches the game's data. Games without the handle get "Sync settings" (opens the game's settings), never a fake success.
import type { GameSyncHandle, GameSyncInfo } from "@obsigama/sdk";
import { t, type MessageKey } from "../i18n";
import { button } from "./components";
import type { HubCtx } from "./context";
import type { LibraryItem } from "./library-model";

export type SyncUi = "unsupported" | "disabled" | "login" | "connect" | "syncing" | "pending" | "error" | "synced";

/** What the button shows for a game's reported sync state. */
export function syncUi(info: GameSyncInfo | null, busy: boolean): SyncUi {
  if (!info) return "unsupported";
  if (busy || info.state === "syncing") return "syncing";
  switch (info.state) {
    case "off": return "disabled";
    case "no-platform": case "not-configured": case "signed-out": case "platform-disabled": return "login";
    case "needs-link": case "link-denied": return "connect";
    case "error": return "error";
    case "synced": return info.unassigned > 0 ? "pending" : "synced";
    default: return "pending";
  }
}

/** One sync per game and account at a time (double clicks, the same game shown twice). */
const inFlight = new Map<string, Promise<GameSyncInfo>>();

function safeStatus(h: GameSyncHandle | null): GameSyncInfo | null {
  if (!h) return null;
  try { return h.status(); } catch { return null; }
}

export function syncButton(parent: HTMLElement, ctx: HubCtx, item: LibraryItem): HTMLButtonElement | null {
  const pid = item.game.plugin_id;
  if (!pid || item.status !== "installed") return null;
  const h = ctx.gameSync(pid);
  const key = `${ctx.scopeKey()}|${pid}`;
  const ui = syncUi(safeStatus(h), inFlight.has(key));
  const name = item.game.name;
  const wrap = parent.createSpan({ cls: "og-sync is-" + ui, attr: { "data-sync": ui } });
  if (ui === "unsupported" || ui === "disabled") {
    return button(wrap, {
      text: t("sync.settings"), icon: "settings", cls: "og-btn-sm",
      label: t(ui === "disabled" ? "sync.disabledName" : "sync.unsupportedName", { name }),
      onClick: () => ctx.openGameSettings(pid),
    });
  }
  if (ui === "login") {
    return button(wrap, { text: t("sync.login"), icon: "log-in", cls: "og-btn-sm", label: t("sync.loginName", { name }), onClick: () => ctx.go({ section: "auth" }) });
  }
  const text = ui === "syncing" ? t("sync.syncing") : ui === "synced" ? t("sync.synced") : ui === "connect" ? t("sync.connect") : t("sync.now");
  const b = button(wrap, {
    text, icon: ui === "synced" ? "check" : ui === "error" ? "alert-triangle" : "refresh-cw", cls: "og-btn-sm",
    label: t(("sync." + ui + "Name") as MessageKey, { name }), disabled: ui === "syncing",
    onClick: async () => {
      if (!h || inFlight.has(key)) return;
      const scope = ctx.scopeKey();
      b.disabled = true; b.setAttribute("aria-busy", "true");
      const run = (async () => h.syncNow())();
      inFlight.set(key, run);
      let after: GameSyncInfo | null = null;
      try { after = await run; } catch { after = safeStatus(h); } finally { inFlight.delete(key); }
      if (ctx.scopeKey() !== scope) { ctx.rerender(); return; } // the account changed meanwhile: no result for it
      const res = syncUi(after, false);
      for (const pfx of ["profile:", "levels:", "game-ach:", "lb:", "library-ids"]) ctx.data.invalidate(pfx);
      ctx.notify(res === "synced" ? t("sync.doneSynced", { name }) : t(("sync.done." + res) as MessageKey, { name }));
      ctx.rerender();
    },
  });
  return b;
}
