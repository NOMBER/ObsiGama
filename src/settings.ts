import { App, Notice, PluginSettingTab, Setting, requireApiVersion, type SettingDefinitionItem } from "obsidian";
import { DEFAULT_SUPABASE_URL, PLATFORM_NAME } from "./brand";
import { serverOf, syncPaused } from "./server";
import type SPlugin from "./main";
import { normalizeTheme, type ThemeSetting } from "./ui/theme";
import { t, type LangSetting } from "./i18n";

export interface LinkedGame {
  userId: string;
  name: string;
  linkedAt: number;
  /** 1.2.0+: server + account (missing in 1.1 records) */
  accountKey?: string;
  gameId?: string;
}

export interface SSettings {
  /** master switch: false = ObsiGama makes no network requests at all */
  online: boolean;
  /** custom server (advanced); empty = the official ObsiGama server */
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** unused; kept so older data.json still loads (network always uses requestUrl) */
  useRequestUrl: boolean;
  /** games the player allowed to sync, per account */
  linkedGames: Record<string, LinkedGame>;
  /**
   * fallbackFingerprint() of invalid custom server fields for which the player confirmed "sync to the built-in
   * server". Empty = not confirmed: sync stays paused (see syncPaused()).
   */
  fallbackConfirmed: string;
  /** hub look: ObsiGama Dark (default), ObsiGama Light, or the active Obsidian theme */
  theme: ThemeSetting;
  /** hub language: follow Obsidian ("auto"), English or Russian */
  language: LangSetting;
}

export const DEFAULT_SETTINGS: SSettings = {
  online: true,
  supabaseUrl: "",
  supabaseAnonKey: "",
  useRequestUrl: false,
  linkedGames: {},
  fallbackConfirmed: "",
  theme: "dark",
  language: "auto",
};

export function normalizeSettings(raw: unknown): SSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<SSettings>;
  return {
    online: r.online !== false,
    supabaseUrl: typeof r.supabaseUrl === "string" ? r.supabaseUrl.trim() : "",
    supabaseAnonKey: typeof r.supabaseAnonKey === "string" ? r.supabaseAnonKey.trim() : "",
    useRequestUrl: r.useRequestUrl === true,
    linkedGames: r.linkedGames && typeof r.linkedGames === "object" ? { ...r.linkedGames } : {},
    fallbackConfirmed: typeof r.fallbackConfirmed === "string" ? r.fallbackConfirmed : "",
    theme: normalizeTheme(r.theme),
    language: r.language === "en" || r.language === "ru" ? r.language : "auto",
  };
}

export class SSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: SPlugin) {
    super(app, plugin);
  }

  /** Declarative settings for Obsidian 1.13+ (searchable). display() is the fallback on older app versions. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const p = this.plugin;
    const st = p.backend.status();
    const games = Object.entries(p.settings.linkedGames);
    return [
      {
        name: "Online / sync",
        desc: `When off, ${PLATFORM_NAME} makes no network requests at all and accepts nothing from games. Games keep working locally; their results wait until you switch this back on.`,
        control: { type: "toggle", key: "online" },
      },
      {
        type: "group",
        heading: t("set.appearance"),
        items: [
          {
            name: t("set.theme"),
            desc: t("set.themeDesc"),
            control: { type: "dropdown", key: "theme", options: themeOptions() },
          },
          {
            name: t("set.language"),
            desc: t("set.languageDesc"),
            control: { type: "dropdown", key: "language", options: languageOptions() },
          },
        ],
      },
      {
        type: "group",
        heading: "Advanced: custom server",
        items: [
          {
            name: "Official server",
            desc: `Leave both fields empty to use the official ${PLATFORM_NAME} server. Only for people running their own copy of the backend.`,
          },
          {
            name: "Server in use",
            desc: serverLine(p.settings),
          },
          {
            name: "Supabase project URL",
            desc: "Project Settings → API → Project URL.",
            control: { type: "text", key: "supabaseUrl", placeholder: DEFAULT_SUPABASE_URL },
          },
          {
            name: "Supabase publishable (anon) key",
            desc: "Project Settings → API keys → publishable key. Never paste a secret or service_role key here.",
            control: { type: "secret", key: "supabaseAnonKey" },
          },
          {
            name: "Apply server settings",
            desc: "Reconnects with the server above (or the official one when the fields are empty).",
            action: () => { void this.applyServer(); },
          },
        ],
      },
      {
        type: "group",
        heading: "Account",
        items: [
          {
            name: st.signedIn ? `Signed in as @${st.username ?? "…"}` : "Not signed in",
            desc: st.signedIn ? "" : `Open the ${PLATFORM_NAME} hub to sign in or create an account.`,
            action: () => { void this.onAccount(); },
          },
        ],
      },
      {
        type: "list",
        heading: "Connected games",
        emptyState: `No game has connected yet. Turn on "Connect to ${PLATFORM_NAME}" in a game's settings.`,
        items: games.map(([key, g]) => ({
          name: g.name || g.gameId || key,
          desc: `Allowed ${new Date(g.linkedAt).toLocaleDateString()}${isOtherAccount(g, st) ? " (for another account or server)" : ""}`,
          action: () => { p.api.unlinkKey(key); this.refresh(); },
        })),
      },
    ];
  }

  getControlValue(key: string): unknown {
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const p = this.plugin;
    if (key === "online") {
      await p.setOnline(Boolean(value));
      return;
    }
    if (key === "theme") {
      p.settings.theme = normalizeTheme(value);
      await p.saveSettings(false);
      p.refreshHub();
      return;
    }
    if (key === "language") {
      p.settings.language = value === "en" || value === "ru" ? value : "auto";
      await p.saveSettings(false);
      p.refreshHub();
      this.refresh();
      return;
    }
    if (key === "supabaseUrl" || key === "supabaseAnonKey") {
      p.settings[key] = (typeof value === "string" ? value : "").trim();
      await p.saveSettings(false);
    }
  }

  display(): void {
    this.renderLegacy();
  }

  private refresh(): void {
    // SettingTab.update() is 1.13.0+; requireApiVersion is the guard the lint rule accepts.
    if (requireApiVersion("1.13.0")) this.update();
    else this.renderLegacy();
  }

  private async applyServer(): Promise<void> {
    const p = this.plugin;
    const srv = serverOf(p.settings);
    await p.saveSettings(true);
    // incomplete or invalid custom fields never leave the hub without a server: the built-in one is used meanwhile
    new Notice(srv.problem ? `${PLATFORM_NAME}: ${srv.problem}` : `${PLATFORM_NAME}: connected to ${srv.custom ? "your server" : "the official server"}`, srv.problem ? 10000 : 4000);
    this.refresh();
  }

  private async onAccount(): Promise<void> {
    const p = this.plugin;
    if (p.backend.status().signedIn) {
      await p.backend.signOut();
      this.refresh();
    } else {
      void p.openHub();
    }
  }

  /** Imperative fallback for Obsidian older than 1.13.0. */
  private renderLegacy(): void {
    const { containerEl } = this;
    const p = this.plugin;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Online / sync")
      .setDesc(`When off, ${PLATFORM_NAME} makes no network requests at all and accepts nothing from games. Games keep working locally; their results wait until you switch this back on.`)
      .addToggle((t) => t.setValue(p.settings.online).onChange(async (v) => {
        await p.setOnline(v);
      }));

    new Setting(containerEl).setName(t("set.appearance")).setHeading();
    new Setting(containerEl).setName(t("set.theme")).setDesc(t("set.themeDesc"))
      .addDropdown((d) => d.addOptions(themeOptions()).setValue(p.settings.theme).onChange(async (v) => {
        p.settings.theme = normalizeTheme(v);
        await p.saveSettings(false);
        p.refreshHub();
      }));
    new Setting(containerEl).setName(t("set.language")).setDesc(t("set.languageDesc"))
      .addDropdown((d) => d.addOptions(languageOptions()).setValue(p.settings.language).onChange(async (v) => {
        p.settings.language = v === "en" || v === "ru" ? v : "auto";
        await p.saveSettings(false);
        p.refreshHub();
        this.renderLegacy();
      }));

    new Setting(containerEl).setName("Advanced: custom server").setHeading();
    containerEl.createEl("p", { cls: "setting-item-description", text: `Leave both fields empty to use the official ${PLATFORM_NAME} server. Only for people running their own copy of the backend.` });
    new Setting(containerEl).setName("Server in use").setDesc(serverLine(p.settings));
    new Setting(containerEl)
      .setName("Supabase project URL")
      .setDesc("Project Settings → API → Project URL.")
      .addText((t) => t.setPlaceholder(DEFAULT_SUPABASE_URL).setValue(p.settings.supabaseUrl)
        .onChange(async (v) => { p.settings.supabaseUrl = v.trim(); await p.saveSettings(false); }));
    new Setting(containerEl)
      .setName("Supabase publishable (anon) key")
      .setDesc("Project Settings → API keys → publishable key. Never paste a secret or service_role key here.")
      .addText((t) => {
        t.inputEl.type = "password";
        t.setPlaceholder("sb_publishable_…").setValue(p.settings.supabaseAnonKey).onChange(async (v) => { p.settings.supabaseAnonKey = v.trim(); await p.saveSettings(false); });
      });
    new Setting(containerEl)
      .setName("Apply server settings")
      .setDesc("Reconnects with the server above (or the official one when the fields are empty).")
      .addButton((b) => b.setButtonText("Apply").onClick(() => { void this.applyServer(); }));

    new Setting(containerEl).setName("Account").setHeading();
    const st = p.backend.status();
    new Setting(containerEl)
      .setName(st.signedIn ? `Signed in as @${st.username ?? "…"}` : "Not signed in")
      .setDesc(st.signedIn ? "" : `Open the ${PLATFORM_NAME} hub to sign in or create an account.`)
      .addButton((b) => st.signedIn
        ? b.setButtonText("Sign out").onClick(async () => { await p.backend.signOut(); this.refresh(); })
        : b.setButtonText(`Open ${PLATFORM_NAME}`).setCta().onClick(() => p.openHub()));

    new Setting(containerEl).setName("Connected games").setHeading();
    const games = Object.entries(p.settings.linkedGames);
    if (!games.length) containerEl.createEl("p", { cls: "setting-item-description", text: "No game has connected yet. Turn on \"Connect to " + PLATFORM_NAME + "\" in a game's settings." });
    for (const [key, g] of games) {
      new Setting(containerEl)
        .setName(g.name || g.gameId || key)
        .setDesc(`Allowed ${new Date(g.linkedAt).toLocaleDateString()}${isOtherAccount(g, st) ? " (for another account or server)" : ""}`)
        .addButton((b) => b.setButtonText("Disconnect").onClick(() => { p.api.unlinkKey(key); this.refresh(); }));
    }
  }
}

/** One line for settings: which server is used, and why the custom fields are ignored if they are. */
export function serverLine(s: { supabaseUrl: string; supabaseAnonKey: string; fallbackConfirmed?: string }): string {
  const srv = serverOf(s);
  if (srv.custom) return `Your server: ${srv.url}`;
  if (srv.problem) {
    const sync = syncPaused(s) ? "Game sync is paused until you fix them or confirm the built-in server in the hub." : "Game sync uses the official server (confirmed).";
    return `Official server for browsing (${srv.problem.replace(/ Using the built-in .*$/, "")} Fix the fields or clear both, then press Apply.) ${sync}`;
  }
  return `Official ${PLATFORM_NAME} server`;
}

function isOtherAccount(g: LinkedGame, st: { userId: string | null; accountKey: string | null }): boolean {
  return g.accountKey ? g.accountKey !== st.accountKey : g.userId !== st.userId;
}

function themeOptions(): Record<string, string> {
  return { dark: t("set.themeDark"), light: t("set.themeLight"), native: t("set.themeNative") };
}

function languageOptions(): Record<string, string> {
  return { auto: t("set.langAuto"), en: "English", ru: "Русский" };
}
