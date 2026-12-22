// Wire protocol between a game plugin (via this SDK) and the OBSIGAMA hub plugin.
// Both sides run in the same Obsidian process; OBSIGAMA holds the account session and the
// Supabase keys. Games never see tokens: they hand batches of events to OBSIGAMA.

import type { GameManifest } from "./manifest";

/** Obsidian plugin id of the OBSIGAMA hub. Stable on purpose: the display name may change, the id should not. */
export const PLATFORM_PLUGIN_ID = "obsigama";
/** Workspace event OBSIGAMA triggers when its API is ready (and on every status change). */
export const PLATFORM_READY_EVENT = "obsigama:ready";
/** Workspace event OBSIGAMA triggers when it unloads. */
export const PLATFORM_UNLOAD_EVENT = "obsigama:unload";
/** Bump only on breaking changes of PlatformAPI. Additions (optional fields, features) keep version 1. */
export const PROTOCOL_VERSION = 1;
/** Version of this SDK, sent with every batch so the hub can tell old and new games apart. */
export const SDK_VERSION = "0.2.3";
/**
 * Optional capabilities a hub may list in `PlatformAPI.features`.
 * - `batched-events`: the server accepts `sessions` roll-ups and `stat` events with `n` (several runs in one event).
 *   Without it the SDK splits those events into ordinary per-run events with derived idempotency keys.
 * - `import-consent`: `requestLink({ importLocal: true })` always asks the player, even if the game is already allowed.
 * - `link-choices` (hub 2.0.0+, SDK 0.2.3): the consent dialog lets the player choose separately whether to import this
 *   device's local progress and whether to add the unassigned results, and LinkResponse reports both choices.
 *   Without it the SDK never imports local progress through the dialog (connect only).
 */
export const FEATURE_BATCHED_EVENTS = "batched-events";
export const FEATURE_IMPORT_CONSENT = "import-consent";
export const FEATURE_LINK_CHOICES = "link-choices";

export type StatValue = number | string;

/**
 * Local bookkeeping on a queued event. Never sent to the hub.
 * - `sent`: handed to the hub at least once. The event is frozen from then on (never merged, never re-keyed),
 *   because the server may already have applied it.
 * - `acct`: the account the event belongs to (`PlatformStatus.accountKey`, or the user id with older hubs).
 *   `null`/missing = not assigned yet; it goes to the next account the player allows (with consent).
 * - `mode`/`part`/`total`: how a multi-run event went out ("whole" to a hub with `batched-events`,
 *   "split" into `total` per-run events `idem.0` … `idem.{total-1}`, of which `part` are acknowledged).
 * - `ops` (SDK 0.2.1): ids of the endRun({ opId }) operations whose results this event carries (several after a merge).
 */
export interface QueueMeta {
  sent?: boolean;
  acct?: string | null;
  mode?: "whole" | "split";
  part?: number;
  total?: number;
  ops?: string[];
}

export type SyncEvent = (
  /** `value` is a delta for sum/count stats and a value otherwise. `n` = number of runs merged into this delta (default 1). */
  | { idem: string; at: number; type: "stat"; payload: { id: string; value: StatValue; n?: number } }
  | { idem: string; at: number; type: "score"; payload: { lb: string; value: number } }
  | { idem: string; at: number; type: "achievement"; payload: { id: string; unlockedAt: number } }
  | { idem: string; at: number; type: "session"; payload: { durationMs: number } }
  /** Several runs of one client day rolled into one event (only created when the queue is long). */
  | { idem: string; at: number; type: "sessions"; payload: { count: number; durationMs: number; longestMs: number; day: string } }
  | {
      idem: string;
      at: number;
      type: "snapshot";
      payload: {
        /** sum/count: the part of the local total NOT covered by queued delta events; other stats: current value */
        stats: Record<string, StatValue>;
        achievements: Record<string, number>;
        best: Record<string, number>;
        /** client time of each "latest" stat value (newest wins on the server) */
        statAt?: Record<string, number>;
      };
    }
) & QueueMeta;

export type SyncEventType = SyncEvent["type"];
/** An event as it goes over the wire (no local bookkeeping). */
export type WireEvent = Omit<SyncEvent, keyof QueueMeta>;

/** Per-event result from the server. accepted/duplicate/rejected/flagged/deferred are final; retry is not. */
export type EventStatus = "accepted" | "duplicate" | "rejected" | "flagged" | "deferred" | "retry";

export interface AwardedBadge {
  id: string;
  name: string;
  description?: string;
  iconUrl?: string | null;
}

export interface EventResult {
  idem: string;
  status: EventStatus;
  reason?: string;
}

export interface SubmitRequest {
  gameId: string;
  pluginId: string;
  manifestVersion: number;
  events: WireEvent[];
  /** SDK version (0.2.0+; missing = 0.1.x) */
  sdk?: string;
  /**
   * SDK 0.2.0+: the account (PlatformStatus.accountKey, or userId with older hubs) these events belong to. A hub that
   * knows the field refuses the batch with `signed-out` unless exactly this account is signed in, and sends it with
   * that account's auth only. Older hubs ignore it (the SDK re-checks the account right before calling submit()).
   */
  accountKey?: string;
}

export type SubmitResponse =
  | {
      ok: true;
      results: EventResult[];
      /** achievements newly unlocked on the server by this batch */
      unlocked: string[];
      /** OBSIGAMA platform badges newly awarded by the server (evaluated server-side, e.g. "10 runs") */
      badges: AwardedBadge[];
      /** account-wide values for this game after the batch (what the OBSIGAMA profile shows) */
      stats: Record<string, StatValue>;
    }
  | { ok: false; error: PlatformError; message?: string; retryAfterMs?: number };

export type PlatformError =
  | "disabled" // OBSIGAMA's "Online / sync" switch is off: OBSIGAMA makes no network requests
  | "signed-out"
  | "not-linked" // the player has not approved this game in OBSIGAMA (or approved another account)
  | "unknown-game" // the game is not registered on the OBSIGAMA server
  | "rate-limited"
  | "network"
  | "server";

export interface PlatformStatus {
  /** OBSIGAMA "Online / sync" master switch. false = OBSIGAMA makes no network requests at all. */
  enabled: boolean;
  /** Supabase URL and key are configured. */
  configured: boolean;
  signedIn: boolean;
  userId: string | null;
  /** OBSIGAMA nickname (profiles.username) */
  username: string | null;
  /**
   * Server + account identity (hub 1.2.0+). Two servers can never share a key, even for the same user id.
   * Older hubs omit it; the SDK then falls back to `userId`.
   */
  accountKey?: string;
}

export interface LinkRequest {
  gameId: string;
  pluginId: string;
  name: string;
  manifest: GameManifest;
  /**
   * This device's progress was synced to a different account before. Hubs with `import-consent` then always ask,
   * and say that local progress will be added to the account that is signed in now.
   */
  importLocal?: boolean;
  /**
   * SDK 0.2.0+: how many results on this device belong to no account yet. If the player allows the game, they are
   * added to the account signed in now, so the hub's dialog should say so.
   */
  unassigned?: number;
  /**
   * SDK 0.2.3: why the dialog opens. "connect" (default): allow the game, nothing imported unless the player ticks it;
   * "import": the player pressed "Import local progress"; "assign": the player pressed "Add to @user".
   */
  intent?: "connect" | "import" | "assign";
  /**
   * SDK 0.2.3: this device has local progress not attributed to the account yet (counts per kind), so the dialog may
   * offer to import it. Never imported without the player's explicit choice.
   */
  importable?: { stats: number; best: number; achievements: number };
}

export type LinkResponse =
  | {
    ok: true; userId: string;
    /** hubs with `link-choices`: the player chose to import this device's local progress into the account */
    importLocal?: boolean;
    /** hubs with `link-choices`: the player chose to add the unassigned results to the account */
    assignUnassigned?: boolean;
  }
  | { ok: false; error: PlatformError | "denied"; message?: string };

/** What OBSIGAMA exposes as `plugin.api`. */
export interface PlatformAPI {
  readonly protocol: number;
  readonly platformName: string;
  /** Optional capabilities (see FEATURE_*). Missing = none. May change at run time (e.g. after the server is upgraded). */
  readonly features?: readonly string[];
  getStatus(): PlatformStatus;
  onStatusChange(cb: (s: PlatformStatus) => void): () => void;
  /** Linked for the currently signed-in account? */
  isLinked(gameId: string): boolean;
  /** Asks the player (modal in OBSIGAMA) to let this game sync to their account. */
  requestLink(req: LinkRequest): Promise<LinkResponse>;
  unlink(gameId: string): void;
  submit(req: SubmitRequest): Promise<SubmitResponse>;
  /** Opens the OBSIGAMA hub view (sign-in / profile). */
  openHub(): void;
  /**
   * SDK 0.2.3 / feature `game-sync`: a game's SDK client registers a narrow handle so the hub's Library can show this
   * game's real sync state and run its own "Sync now". Returns the unregister function. The handle gives the hub no
   * access to the game's data, only these calls.
   */
  registerGameSync?(handle: GameSyncHandle): () => void;
}

export const FEATURE_GAME_SYNC = "game-sync";

/** What the hub may know about one game's sync (no data, no queue contents). */
export interface GameSyncInfo {
  /** SyncState of the game's SDK client: off, needs-link, syncing, synced, pending, error, signed-out, ... */
  state: string;
  pending: number;
  unassigned: number;
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface GameSyncHandle {
  gameId: string;
  pluginId: string;
  sdkVersion: string;
  status(): GameSyncInfo;
  /** Same as the game's own "Sync now" (may show the consent dialog). Resolves with the state after it. */
  syncNow(): Promise<GameSyncInfo>;
  onStatus(cb: (s: GameSyncInfo) => void): () => void;
}
