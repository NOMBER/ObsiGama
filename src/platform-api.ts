// The in-process API game plugins use (through @obsigama/sdk). OBSIGAMA holds the session; games never see keys.
import { App, Modal, Setting } from "obsidian";
import {
  FEATURE_BATCHED_EVENTS, FEATURE_GAME_SYNC, FEATURE_IMPORT_CONSENT, FEATURE_LINK_CHOICES, PROTOCOL_VERSION, type GameSyncHandle, type AwardedBadge, type EventResult, type LinkRequest, type PlatformError, type LinkResponse, type PlatformAPI, type PlatformStatus,
  type SubmitRequest, type SubmitResponse,
} from "@obsigama/sdk";
import { PLATFORM_NAME } from "./brand";
import type SPlugin from "./main";
import { OfflineError } from "./net";
import { isAccountChanged } from "./session-epoch";
import { addLink, findLink, removeLink } from "./links";

export class SPlatformAPI implements PlatformAPI {
  readonly protocol = PROTOCOL_VERSION;
  readonly platformName = PLATFORM_NAME;
  private subs = new Set<(s: PlatformStatus) => void>();
  private pendingLinks = new Map<string, Promise<LinkResponse>>();
  /** feature game-sync: SDK clients of the games running now, by plugin id (the Library's "Sync now") */
  readonly gameSync = new GameSyncRegistry();

  constructor(private plugin: SPlugin) {
    plugin.backend.onChange(() => this.notify());
  }

  /**
   * Capabilities for SDK 0.2.0+. `batched-events` only once the server is known to have ingest_batch_v2
   * (migration 7); until then games send one event per run, which every server counts.
   */
  get features(): readonly string[] {
    return this.plugin.backend.supportsBatchedEvents() ? [FEATURE_BATCHED_EVENTS, FEATURE_IMPORT_CONSENT, FEATURE_LINK_CHOICES, FEATURE_GAME_SYNC] : [FEATURE_IMPORT_CONSENT, FEATURE_LINK_CHOICES, FEATURE_GAME_SYNC];
  }

  getStatus(): PlatformStatus {
    const s = this.plugin.backend.status();
    // paused fallback: games see "not configured" and keep their results; nothing goes to a project the player did not choose
    const st: PlatformStatus = { enabled: s.online, configured: s.configured && !s.syncPaused, signedIn: s.signedIn, userId: s.userId, username: s.username };
    if (s.accountKey) st.accountKey = s.accountKey;
    return st;
  }

  onStatusChange(cb: (s: PlatformStatus) => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }

  notify(): void {
    const st = this.getStatus();
    for (const cb of this.subs) { try { cb(st); } catch (e) { console.error("[OBSIGAMA] status listener", e); } }
  }

  registerGameSync(handle: GameSyncHandle): () => void {
    return this.gameSync.register(handle);
  }

  isLinked(gameId: string): boolean {
    const st = this.plugin.backend.status();
    if (!st.userId || !st.accountKey) return false;
    const r = findLink(this.plugin.settings.linkedGames, st.accountKey, st.userId, gameId);
    if (r.migrated) void this.plugin.saveSettings(false);
    return r.linked;
  }

  requestLink(req: LinkRequest): Promise<LinkResponse> {
    const st = this.getStatus();
    if (!st.enabled) return Promise.resolve({ ok: false, error: "disabled", message: `${PLATFORM_NAME} is offline` });
    if (!st.configured) {
      void this.plugin.openHub();
      return Promise.resolve({ ok: false, error: "server", message: pausedMessage(this.plugin.backend.status().syncPaused) });
    }
    if (!st.signedIn || !st.userId) {
      void this.plugin.openHub();
      return Promise.resolve({ ok: false, error: "signed-out", message: `Sign in to ${PLATFORM_NAME} first` });
    }
    // import-consent: progress synced to another account before, or results that belong to no account yet,
    // always need a fresh "yes" that names the account
    if (!linkNeedsDialog(req, this.isLinked(req.gameId))) return Promise.resolve({ ok: true, userId: st.userId, importLocal: false, assignUnassigned: false });
    const accountKey = this.plugin.backend.status().accountKey;
    if (!accountKey) return Promise.resolve({ ok: false, error: "signed-out" });
    const pendingKey = `${accountKey}::${req.gameId}::${req.intent === "import" ? "import" : "link"}`;
    const existing = this.pendingLinks.get(pendingKey);
    if (existing) return existing;
    const userId = st.userId;
    const p = new Promise<LinkResponse>((resolve) => {
      new ConsentModal(this.plugin.app, req.name || req.gameId, st.username, consentChoices(req), (allowed, picked) => {
        this.pendingLinks.delete(pendingKey);
        if (!allowed) return resolve({ ok: false, error: "denied" });
        // the player may have switched account while the dialog was open: the answer is only for the account it named
        if (this.plugin.backend.status().accountKey !== accountKey) return resolve({ ok: false, error: "signed-out", message: "The account changed; try again." });
        addLink(this.plugin.settings.linkedGames, accountKey, userId, req.gameId, req.name, Date.now());
        void this.plugin.saveSettings(false).finally(() => {
          this.notify();
          resolve({ ok: true, userId, importLocal: picked.importLocal, assignUnassigned: picked.assignUnassigned });
        });
      }).open();
    });
    this.pendingLinks.set(pendingKey, p);
    return p;
  }

  /** Disconnects a game from the account that is signed in now. */
  unlink(gameId: string): void {
    const st = this.plugin.backend.status();
    removeLink(this.plugin.settings.linkedGames, st.accountKey, st.userId, gameId);
    void this.plugin.saveSettings(false);
    this.notify();
  }

  /** Removes one record from settings (any account). */
  unlinkKey(key: string): void {
    delete this.plugin.settings.linkedGames[key];
    void this.plugin.saveSettings(false);
    this.notify();
  }

  async submit(req: SubmitRequest): Promise<SubmitResponse> {
    const st = this.getStatus();
    if (!st.enabled) return { ok: false, error: "disabled" };
    if (!st.configured) return { ok: false, error: "server", message: pausedMessage(this.plugin.backend.status().syncPaused) };
    if (!st.signedIn) return { ok: false, error: "signed-out" };
    // the batch belongs to one account: refuse it unless that account is the one signed in now (SDK 0.2.0+ sends it)
    const current = this.plugin.backend.status().accountKey;
    if (typeof req.accountKey === "string" && !submitAccountMatches(req.accountKey, current, st.userId)) {
      return { ok: false, error: "signed-out", message: "The account changed; results wait for the account they belong to." };
    }
    if (!this.isLinked(req.gameId)) return { ok: false, error: "not-linked" };
    if (!Array.isArray(req.events) || req.events.length > 200) return { ok: false, error: "server", message: "bad batch" };
    try {
      const client: Record<string, unknown> = { hub: this.plugin.manifest.version };
      if (typeof req.sdk === "string" && req.sdk.length <= 20) client.sdk = req.sdk;
      // pinned to the account checked above (for SDK 0.1.x, which sends no accountKey: the account signed in now)
      const data = await this.plugin.backend.ingest(req.gameId, req.manifestVersion, req.events, client, current ?? undefined);
      if (typeof data.error === "string") {
        const e = data.error;
        const known: PlatformError[] = ["disabled", "signed-out", "not-linked", "unknown-game", "rate-limited", "network", "server"];
        return {
          ok: false,
          error: known.includes(e as PlatformError) ? (e as PlatformError) : "server",
          message: typeof data.message === "string" ? data.message : e === "unknown-game" ? `This game is not registered on ${PLATFORM_NAME} yet` : undefined,
          retryAfterMs: typeof data.retryAfterMs === "number" ? data.retryAfterMs : undefined,
        };
      }
      return {
        ok: true,
        results: (data.results ?? []) as EventResult[],
        unlocked: (data.unlocked ?? []) as string[],
        badges: (data.badges ?? []) as AwardedBadge[],
        stats: (data.stats ?? {}) as Record<string, number | string>,
      };
    } catch (e) {
      if (e instanceof OfflineError) return { ok: false, error: "disabled" };
      if (isAccountChanged(e)) return { ok: false, error: "signed-out", message: (e as Error).message };
      const msg = (e as Error)?.message ?? String(e);
      const status = (e as { status?: number })?.status;
      return { ok: false, error: status && status >= 500 ? "server" : "network", message: msg };
    }
  }

  openHub(): void {
    void this.plugin.openHub();
  }
}

function pausedMessage(paused: boolean): string {
  return paused
    ? `Sync is paused: the custom server in ${PLATFORM_NAME} settings is invalid. Results stay in the game until you fix it or confirm the built-in server in ${PLATFORM_NAME}.`
    : `${PLATFORM_NAME} has no server configured`;
}

/**
 * SubmitRequest.accountKey matches the account signed in now. The SDK sends PlatformStatus.accountKey; with a bare
 * user id (state from a hub that had no account keys) only the same user on the same server would match, which
 * cannot be told apart here, so a bare id is accepted only when the hub has no account key either.
 */
export function submitAccountMatches(expected: string, currentKey: string | null, currentUserId: string | null): boolean {
  if (currentKey) return expected === currentKey;
  return currentUserId != null && expected === currentUserId;
}

/** Results the game says belong to no account yet (SDK 0.2.0+), sanitised. */
/** Handles registered by games' SDK clients (feature game-sync). Keyed by the plugin id Obsidian reports. */
export class GameSyncRegistry {
  private byPlugin = new Map<string, GameSyncHandle>();
  private subs = new Set<() => void>();
  register(h: GameSyncHandle): () => void {
    if (!h || typeof h.pluginId !== "string" || typeof h.syncNow !== "function" || typeof h.status !== "function") return () => {};
    this.byPlugin.set(h.pluginId, h);
    let off: (() => void) | null = null;
    try { off = typeof h.onStatus === "function" ? h.onStatus(() => this.changed()) : null; } catch { off = null; }
    this.changed();
    return () => {
      if (this.byPlugin.get(h.pluginId) === h) this.byPlugin.delete(h.pluginId);
      try { off?.(); } catch { /* ignore */ }
      this.changed();
    };
  }
  get(pluginId: string): GameSyncHandle | null {
    return this.byPlugin.get(pluginId) ?? null;
  }
  onChange(cb: () => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
  private changed(): void {
    for (const cb of this.subs) { try { cb(); } catch (e) { console.error("[OBSIGAMA] game sync listener", e); } }
  }
}

export function unassignedCount(req: Pick<LinkRequest, "unassigned">): number {
  const n = req.unassigned;
  return typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/** The consent dialog is skipped only for a game already allowed for this account that brings nothing new to add. */
export function linkNeedsDialog(req: Pick<LinkRequest, "importLocal" | "unassigned" | "intent">, alreadyLinked: boolean): boolean {
  return !alreadyLinked || req.importLocal === true || unassignedCount(req) > 0 || req.intent === "import";
}

/** How many items of local progress a game says it could import (sanitised). */
export function importableCount(req: Pick<LinkRequest, "importable">): number {
  const c = req.importable;
  if (!c || typeof c !== "object") return 0;
  let n = 0;
  for (const v of [c.stats, c.best, c.achievements]) if (typeof v === "number" && Number.isFinite(v)) n += Math.max(0, Math.floor(v));
  return n;
}

export interface ConsentChoices {
  /** "Import local progress" dialog: allowing means importing, nothing else is asked */
  importOnly: boolean;
  /** items of local progress (0: no import checkbox) */
  importable: number;
  importDefault: boolean;
  /** the progress here was synced to another account before (warning) */
  otherAccount: boolean;
  unassigned: number;
  assignDefault: boolean;
}

/**
 * IV-A.6: allowing a game never imports this device's local progress by itself. Import is a checkbox, off unless the
 * player pressed "Import local progress". Unassigned results: ticked for "Add to @user" and for the very first
 * connection of this device (they were waiting for it), unticked when the device was linked to another account before.
 */
export function consentChoices(req: Pick<LinkRequest, "importLocal" | "unassigned" | "intent" | "importable">): ConsentChoices {
  const importOnly = req.intent === "import";
  const importable = importableCount(req);
  const unassigned = importOnly ? 0 : unassignedCount(req);
  return {
    importOnly, importable,
    importDefault: importOnly,
    otherAccount: req.importLocal === true && !importOnly,
    unassigned,
    assignDefault: unassigned > 0 && (req.intent === "assign" || req.importLocal !== true),
  };
}

class ConsentModal extends Modal {
  private decided = false;
  private picked: { importLocal: boolean; assignUnassigned: boolean };
  constructor(app: App, private gameName: string, private username: string | null, private c: ConsentChoices,
    private done: (allowed: boolean, picked: { importLocal: boolean; assignUnassigned: boolean }) => void) {
    super(app);
    this.picked = { importLocal: c.importDefault, assignUnassigned: c.assignDefault };
  }
  onOpen(): void {
    const { contentEl, c } = this;
    const who = `your ${PLATFORM_NAME} account${this.username ? ` @${this.username}` : ""}`;
    if (c.importOnly) {
      this.setTitle(`Import local progress into ${this.username ? "@" + this.username : PLATFORM_NAME}?`);
      contentEl.createEl("p", {
        text: `${this.gameName} will add the progress saved on this device (${c.importable} stat(s), best score(s) and achievement(s)) to ${who}. Totals are merged (the higher value is kept), nothing is removed. This cannot be undone from the game.`,
      });
    } else {
      this.setTitle(`Connect ${this.gameName} to ${PLATFORM_NAME}?`);
      contentEl.createEl("p", {
        text: `${this.gameName} will send your results to ${who} after each run. It never gets your password or login token. You can disconnect it any time in ${PLATFORM_NAME} settings.`,
      });
      if (c.otherAccount) {
        contentEl.createEl("p", { cls: "mod-warning", text: `The progress saved in this vault was synced to another account before. It stays with that account unless you choose to import it below.` });
      }
      if (c.importable > 0) {
        new Setting(contentEl)
          .setName(`Import local progress into ${this.username ? "@" + this.username : "this account"}`)
          .setDesc(`${c.importable} stat(s), best score(s) and achievement(s) saved on this device. Off: only results from now on are sent.`)
          .addToggle((tg) => tg.setValue(this.picked.importLocal).onChange((v) => { this.picked.importLocal = v; }));
      }
      if (c.unassigned > 0) {
        new Setting(contentEl)
          .setName(`Add ${c.unassigned} unassigned result(s)`)
          .setDesc(`Recorded in this vault without an account (sync off, signed out, or another account signed in). Off: they stay only on this device.`)
          .addToggle((tg) => tg.setValue(this.picked.assignUnassigned).onChange((v) => { this.picked.assignUnassigned = v; }));
      }
    }
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Not now").onClick(() => this.finish(false)))
      .addButton((b) => b.setButtonText(c.importOnly ? "Import" : "Allow").setCta().onClick(() => this.finish(true)));
  }
  private finish(v: boolean): void {
    this.decided = true;
    this.done(v, this.c.importOnly ? { importLocal: true, assignUnassigned: false } : { ...this.picked });
    this.close();
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.decided) this.done(false, { importLocal: false, assignUnassigned: false });
  }
}
