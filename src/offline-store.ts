// The offline cache file (offline-cache.json in this plugin's folder) and read-only access to games' SDK files.
import { twoFileStorage, type AdapterLike } from "@obsigama/sdk";
import type { Plugin } from "obsidian";
import type { CatalogGame } from "./backend";
import { emptyOfflineCache, forgetAccount, normalizeOfflineCache, readLocalProgress, type LocalProgress, type OfflineCacheData } from "./offline";

const SAVE_DELAY_MS = 2000;

export class OfflineStore {
  data: OfflineCacheData = emptyOfflineCache();
  private timer: number | null = null;
  private loaded = false;
  private file: ReturnType<typeof twoFileStorage> | null = null;

  constructor(private plugin: Plugin) {}

  private get dir(): string {
    return this.plugin.manifest.dir ?? `${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
  }

  private get adapter(): AdapterLike {
    return this.plugin.app.vault.adapter;
  }

  private get store(): ReturnType<typeof twoFileStorage> {
    return (this.file ??= twoFileStorage(this.adapter, `${this.dir}/offline-cache.json`));
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await this.store.load();
      this.data = normalizeOfflineCache(raw);
    } catch {
      this.data = emptyOfflineCache();
    }
  }

  setCatalog(server: string, games: CatalogGame[]): void {
    this.data.catalog = { server, at: Date.now(), games };
    this.scheduleSave();
  }

  setLibrary(accountKey: string, libraryIds: string[]): void {
    this.data.accounts[accountKey] = { at: Date.now(), libraryIds };
    this.scheduleSave();
  }

  touchRecent(gameId: string): void {
    this.data.recent[gameId] = Date.now();
    this.scheduleSave();
  }

  toggleFavourite(gameId: string): boolean {
    const f = new Set(this.data.favourites);
    const on = !f.has(gameId);
    if (on) f.add(gameId); else f.delete(gameId);
    this.data.favourites = [...f];
    this.scheduleSave();
    return on;
  }

  /** 2.0 keeps favourites and launches per account (src/ui/prefs.ts); the 1.2.0 device-wide copy is dropped. */
  clearLegacy(): void {
    if (!this.data.favourites.length && !Object.keys(this.data.recent).length) return;
    this.data.favourites = [];
    this.data.recent = {};
    this.scheduleSave();
  }

  /** Sign-out: the account's private data leaves this device's cache right away. */
  async forget(accountKey: string): Promise<void> {
    this.data = forgetAccount(this.data, accountKey);
    await this.flush();
  }

  /** A game's local progress from its SDK file (never written by the hub). */
  async readProgress(pluginId: string): Promise<LocalProgress | null> {
    if (!/^[a-z0-9-]+$/.test(pluginId)) return null;
    try {
      const raw = await twoFileStorage(this.adapter, `${this.plugin.app.vault.configDir}/plugins/${pluginId}/obsigama-sync.json`).load();
      return readLocalProgress(raw);
    } catch {
      return null;
    }
  }

  private scheduleSave(): void {
    if (this.timer != null) return;
    this.timer = window.setTimeout(() => { this.timer = null; void this.flush(); }, SAVE_DELAY_MS);
  }

  /** Writes now if a save is scheduled (plugin unload). */
  async flushPending(): Promise<void> {
    if (this.timer != null) await this.flush();
  }

  async flush(): Promise<void> {
    if (this.timer != null) { window.clearTimeout(this.timer); this.timer = null; }
    try {
      await this.store.save(this.data);
    } catch (e) {
      console.warn("[ObsiGama] could not save the offline cache", e);
    }
  }
}
