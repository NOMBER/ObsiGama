import { Modal, Notice, Plugin, Setting, type App, type WorkspaceLeaf } from "obsidian";
import { PLATFORM_READY_EVENT, PLATFORM_UNLOAD_EVENT } from "@obsigama/sdk";
import { Backend } from "./backend";
import { DEFAULT_SUPABASE_URL, HUB_VIEW_TYPE, PLATFORM_NAME, RIBBON_ICON } from "./brand";
import { SPlatformAPI } from "./platform-api";
import { normalizeSettings, SSettingTab, type SSettings } from "./settings";
import { PluginDataFile } from "./plugin-data";
import { OfflineStore } from "./offline-store";
import { fallbackFingerprint, serverOf } from "./server";
import { HubView } from "./views/hub-view";
import { PrefsStore } from "./ui/prefs-store";
import { setLanguage } from "./i18n";
import { obsidianLanguage } from "./views/time";

export default class SPlugin extends Plugin {
  settings!: SSettings;
  dataFile!: PluginDataFile;
  backend!: Backend;
  /** offline cache (catalog, library ids, recent launches, favourites) */
  offline!: OfflineStore;
  /** per-account favourites / hidden games / launches and device view preferences (data.json "__ui") */
  prefs!: PrefsStore;
  /** Public API for game plugins (see packages/sdk). */
  api!: SPlatformAPI;

  async onload(): Promise<void> {
    this.dataFile = new PluginDataFile(this);
    this.settings = normalizeSettings(await this.loadData());
    this.backend = new Backend(this, () => this.settings, this.dataFile);
    this.offline = new OfflineStore(this);
    this.prefs = new PrefsStore(this);
    setLanguage(this.settings.language, obsidianLanguage());
    this.backend.beforeSignOut = (key) => this.offline.forget(key);
    this.api = new SPlatformAPI(this);

    this.registerView(HUB_VIEW_TYPE, (leaf: WorkspaceLeaf) => new HubView(leaf, this));
    this.addRibbonIcon(RIBBON_ICON, PLATFORM_NAME, () => this.openHub());
    this.addCommand({ id: "open-hub", name: `Open ${PLATFORM_NAME}`, callback: () => this.openHub() });
    this.addCommand({ id: "toggle-online", name: `Toggle ${PLATFORM_NAME} online / sync`, callback: () => this.setOnline(!this.settings.online) });
    this.addSettingTab(new SSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(async () => {
      await this.backend.reconfigure();
      // tell game plugins that loaded before us that the API is ready
      this.app.workspace.trigger(PLATFORM_READY_EVENT);
    });
  }

  onunload(): void {
    this.app.workspace.trigger(PLATFORM_UNLOAD_EVENT);
    this.backend?.teardown();
    void this.offline?.flushPending();
    void this.prefs?.flushPending();
  }

  /** data.json was changed by a sync tool (Obsidian Sync, git, …): take the new settings and reconnect if needed. */
  async onExternalSettingsChange(): Promise<void> {
    this.settings = normalizeSettings(await this.loadData());
    await this.prefs.reload();
    await this.backend.reconfigure();
    this.backend.changed();
    this.refreshHub();
    this.api.notify();
  }

  async saveSettings(reconnect: boolean): Promise<void> {
    await this.dataFile.merge({ ...this.settings });
    if (reconnect) await this.backend.reconfigure();
  }

  async setOnline(on: boolean): Promise<void> {
    this.settings.online = on;
    await this.saveSettings(true);
    new Notice(`${PLATFORM_NAME} is ${on ? "online" : "offline: no network requests"}`);
  }

  /** Theme or language changed: open hub views draw again. */
  refreshHub(): void {
    setLanguage(this.settings.language, obsidianLanguage());
    for (const leaf of this.app.workspace.getLeavesOfType(HUB_VIEW_TYPE)) {
      const v = leaf.view;
      if (v instanceof HubView) v.refresh();
    }
  }

  async openHub(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(HUB_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = ws.getLeaf("tab");
      await leaf.setViewState({ type: HUB_VIEW_TYPE, active: true });
    }
    await ws.revealLeaf(leaf);
  }

  /**
   * The player explicitly agrees that, while the custom server fields are invalid, game progress syncs to the
   * built-in server. Tied to the fields as they are now: editing them pauses sync again.
   */
  async confirmFallback(): Promise<void> {
    if (!serverOf(this.settings).problem) return;
    const ok = await new Promise<boolean>((resolve) => new FallbackModal(this.app, resolve).open());
    if (!ok) return;
    this.settings.fallbackConfirmed = fallbackFingerprint(this.settings);
    await this.saveSettings(false);
    this.backend.changed();
    this.api.notify();
    new Notice(`Game sync uses the built-in ${PLATFORM_NAME} server until the custom server is fixed.`);
  }

  openSettings(): void {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }
}

class FallbackModal extends Modal {
  private decided = false;
  constructor(app: App, private done: (ok: boolean) => void) { super(app); }
  onOpen(): void {
    this.setTitle("Sync game progress to the built-in server?");
    this.contentEl.createEl("p", {
      text: `Your custom server settings are invalid, so ${PLATFORM_NAME} cannot reach the project you configured. If you continue, results from your games are sent to the built-in ${PLATFORM_NAME} server (${DEFAULT_SUPABASE_URL}) and the account signed in there, not to your own project. Choose "Keep paused" to keep results in your games until you fix the settings.`,
    });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Keep paused").onClick(() => this.finish(false)))
      .addButton((b) => b.setButtonText("Use the built-in server").onClick(() => this.finish(true)));
  }
  private finish(v: boolean): void { this.decided = true; this.done(v); this.close(); }
  onClose(): void { this.contentEl.empty(); if (!this.decided) this.done(false); }
}
