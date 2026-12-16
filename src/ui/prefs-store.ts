// Loads and saves the UI preferences (src/ui/prefs.ts) in data.json under "__ui", debounced, through the
// serialized PluginDataFile so it never races the session or the settings.
import type { PluginDataFile } from "../plugin-data";
import {
  emptyPrefs, getScope, importLegacy, normalizePrefs, toggleFavorite, toggleHidden, touchRecent,
  type DevicePrefs, type ScopePrefs, type UiPrefsData,
} from "./prefs";

export const PREFS_KEY = "__ui";
const SAVE_DELAY_MS = 1500;

export interface PrefsHost {
  loadData(): Promise<unknown>;
  dataFile: Pick<PluginDataFile, "merge">;
}

export class PrefsStore {
  data: UiPrefsData = emptyPrefs();
  private loaded: Promise<void> | null = null;
  private timer: number | null = null;
  private listeners = new Set<() => void>();

  constructor(private host: PrefsHost) {}

  load(): Promise<void> {
    return (this.loaded ??= (async () => {
      try {
        const raw = (await this.host.loadData()) as Record<string, unknown> | null;
        this.data = normalizePrefs(raw?.[PREFS_KEY]);
      } catch {
        this.data = emptyPrefs();
      }
    })());
  }

  /** data.json changed on disk (Obsidian Sync): take the new copy. */
  async reload(): Promise<void> {
    this.loaded = null;
    await this.load();
    this.emit();
  }

  scope(key: string): ScopePrefs { return getScope(this.data, key); }

  get device(): DevicePrefs { return this.data.device; }

  setDevice(patch: Partial<DevicePrefs>): void {
    this.data = { ...this.data, device: { ...this.data.device, ...patch } };
    this.schedule();
  }

  toggleFavorite(scope: string, gameId: string): boolean {
    this.data = toggleFavorite(this.data, scope, gameId);
    this.schedule();
    return this.scope(scope).favorites.includes(gameId);
  }

  toggleHidden(scope: string, gameId: string): boolean {
    this.data = toggleHidden(this.data, scope, gameId);
    this.schedule();
    return this.scope(scope).hidden.includes(gameId);
  }

  touchRecent(scope: string, gameId: string): void {
    this.data = touchRecent(this.data, scope, gameId);
    this.schedule();
  }

  /** One-time move of 1.2.0's device-wide favourites/recent (offline-cache.json) into the current scope. */
  importLegacy(scope: string, legacy: { favourites: string[]; recent: Record<string, number> }): boolean {
    if (this.data.legacyImported) return false;
    this.data = importLegacy(this.data, scope, legacy);
    this.schedule();
    return true;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void { for (const cb of this.listeners) cb(); }

  private schedule(): void {
    this.emit();
    if (this.timer != null) return;
    this.timer = window.setTimeout(() => { this.timer = null; void this.flush(); }, SAVE_DELAY_MS);
  }

  async flush(): Promise<void> {
    if (this.timer != null) { window.clearTimeout(this.timer); this.timer = null; }
    try {
      await this.host.dataFile.merge({ [PREFS_KEY]: this.data });
    } catch (e) {
      console.warn("[ObsiGama] could not save UI preferences", e);
    }
  }

  async flushPending(): Promise<void> {
    if (this.timer != null) await this.flush();
  }
}
