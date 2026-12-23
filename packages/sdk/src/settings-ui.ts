// Ready-made "Connect to OBSIGAMA" toggle + live sync status for a game's settings tab.
// Pass Obsidian's `Setting` class in, so the SDK itself stays dependency-free.

import type { SClient, SyncStatus } from "./client";

export interface ToggleLike {
  setValue(v: boolean): unknown;
  onChange(cb: (v: boolean) => unknown): unknown;
}
export interface ButtonLike {
  setButtonText(t: string): unknown;
  onClick(cb: (evt: MouseEvent) => unknown): unknown;
}
export interface SettingLike {
  /** Obsidian's Setting has it; used to hide the "unassigned results" row when there are none */
  settingEl?: HTMLElement;
  setName(n: string): unknown;
  setDesc(d: string): unknown;
  addToggle(cb: (t: ToggleLike) => unknown): unknown;
  addButton(cb: (b: ButtonLike) => unknown): unknown;
}
export type SettingCtor = new (containerEl: HTMLElement) => SettingLike;

export type SdkLang = "en" | "ru";

const T = {
  en: {
    name: (p: string) => `Connect to ${p}`,
    desc: (p: string) => `Off by default. When on, your stats, best scores and achievements are sent to your ${p} account after every run. The game works the same without it. Requires the ${p} plugin and an ${p} account.`,
    status: "Sync status",
    syncNow: "Sync now",
    open: (p: string) => `Open ${p}`,
    st: {
      off: "Off. Progress is saved only on this device.",
      "no-platform": (p: string) => `${p} is not installed or not enabled in this vault. Progress is kept locally.`,
      "platform-disabled": (p: string) => `${p} is offline (its "Online / sync" switch is off). Results wait in the queue.`,
      "not-configured": (p: string) => `${p} has no server configured yet. Open ${p} settings.`,
      "signed-out": (p: string) => `Sign in to ${p} to sync. Results wait in the queue.`,
      "needs-link": (p: string) => `Press "Sync now" and allow this game in ${p}.`,
      "link-denied": (p: string) => `Not allowed in ${p}. Press "Sync now" to ask again.`,
      syncing: "Syncing…",
      synced: "Synced",
      pending: "Waiting to sync",
      error: "Sync failed, will retry",
    },
    pending: (n: number) => `${n} pending`,
    last: (d: string) => `last sync ${d}`,
    as: (u: string) => `as ${u}`,
    unassigned: (n: number) => `${n} not assigned to an account`,
    assignName: "Results not assigned to an account",
    assignDesc: (n: number, u: string | null, p: string) => `${n} result(s) on this device belong to no ${p} account yet (played while sync was off, while signed out, or while another account was signed in). They are kept here until you choose.${u ? ` Add them to @${u}?` : ` Sign in to ${p} to add them to your account.`}`,
    assignBtn: (u: string | null) => (u ? `Add to @${u}` : "Add to my account"),
    importName: "Local progress on this device",
    importDesc: (n: number, u: string, p: string) => `This device has ${n} stat(s), best score(s) or achievement(s) that are not in @${u} on ${p} (for example played before connecting, or by another account). Connecting does not import them. Import them into @${u}? ${p} asks you to confirm.`,
    importBtn: (u: string) => `Import into @${u}`,
    importedAt: (d: string) => `Imported ${d}.`,
  },
  ru: {
    name: (p: string) => `Подключить к ${p}`,
    desc: (p: string) => `По умолчанию выключено. Если включить, статистика, рекорды и достижения отправляются в ваш аккаунт ${p} после каждого забега. Без этого игра работает так же. Нужен плагин ${p} и аккаунт в нём.`,
    status: "Синхронизация",
    syncNow: "Синхронизировать",
    open: (p: string) => `Открыть ${p}`,
    st: {
      off: "Выключено. Прогресс хранится только на этом устройстве.",
      "no-platform": (p: string) => `${p} не установлен или выключен в этом хранилище. Прогресс сохраняется локально.`,
      "platform-disabled": (p: string) => `${p} офлайн (выключен переключатель «Онлайн / синхронизация»). Результаты ждут в очереди.`,
      "not-configured": (p: string) => `В ${p} не настроен сервер. Откройте настройки ${p}.`,
      "signed-out": (p: string) => `Войдите в ${p}, чтобы синхронизировать. Результаты ждут в очереди.`,
      "needs-link": (p: string) => `Нажмите «Синхронизировать» и разрешите игру в ${p}.`,
      "link-denied": (p: string) => `Доступ в ${p} не разрешён. Нажмите «Синхронизировать», чтобы спросить снова.`,
      syncing: "Синхронизация…",
      synced: "Синхронизировано",
      pending: "Ожидает отправки",
      error: "Ошибка, повторим позже",
    },
    pending: (n: number) => `в очереди: ${n}`,
    last: (d: string) => `последняя: ${d}`,
    as: (u: string) => `как ${u}`,
    unassigned: (n: number) => `без аккаунта: ${n}`,
    assignName: "Результаты без аккаунта",
    assignDesc: (n: number, u: string | null, p: string) => `Результатов на этом устройстве, ещё не привязанных к аккаунту ${p}: ${n} (сыграны при выключенной синхронизации, без входа или под другим аккаунтом). Они хранятся здесь, пока вы не решите.${u ? ` Добавить их в @${u}?` : ` Войдите в ${p}, чтобы добавить их в свой аккаунт.`}`,
    assignBtn: (u: string | null) => (u ? `Добавить в @${u}` : "Добавить в мой аккаунт"),
    importName: "Локальный прогресс на этом устройстве",
    importDesc: (n: number, u: string, p: string) => `На этом устройстве есть статистика, рекорды или достижения (${n}), которых нет в @${u} в ${p} (например, сыгранные до подключения или другим аккаунтом). При подключении они не переносятся. Импортировать их в @${u}? ${p} попросит подтвердить.`,
    importBtn: (u: string) => `Импортировать в @${u}`,
    importedAt: (d: string) => `Импортировано ${d}.`,
  },
};

/** One-line human status, e.g. for a game's menu or HUD. */
export function statusText(s: SyncStatus, lang: SdkLang = "en"): string {
  const t = T[lang] ?? T.en;
  const v = t.st[s.state];
  const parts = [typeof v === "function" ? v(s.platformName) : v];
  if (s.username && (s.state === "synced" || s.state === "pending")) parts.push(t.as("@" + s.username));
  if (s.pending && s.state !== "off") parts.push(t.pending(s.pending));
  if (s.unassigned) parts.push(t.unassigned(s.unassigned));
  if (s.lastSyncAt) parts.push(t.last(new Date(s.lastSyncAt).toLocaleString(lang)));
  if (s.lastError && (s.state === "error" || s.state === "pending")) parts.push(`(${s.lastError})`);
  return parts.join(" · ");
}

/**
 * Adds the toggle and a live status row. Call from your PluginSettingTab.display().
 * Returns a dispose function: call it from hide() to stop status updates.
 */
export function addConnectSetting(containerEl: HTMLElement, client: SClient, Setting: SettingCtor, opts: { lang?: SdkLang } = {}): () => void {
  const t = T[opts.lang ?? "en"] ?? T.en;
  const p = client.platformName;
  const toggleRow = new Setting(containerEl);
  toggleRow.setName(t.name(p));
  toggleRow.setDesc(t.desc(p));
  toggleRow.addToggle((tg) => {
    tg.setValue(client.isConnectEnabled());
    tg.onChange((v) => { void client.setConnect(v); });
  });
  const statusRow = new Setting(containerEl);
  statusRow.setName(t.status);
  statusRow.addButton((b) => { b.setButtonText(t.syncNow); b.onClick(() => { void client.syncNow(); }); });
  statusRow.addButton((b) => { b.setButtonText(t.open(p)); b.onClick(() => client.openPlatform()); });
  // Unassigned results: only ever added to an account by this explicit button (or the hub's consent dialog).
  const assignRow = new Setting(containerEl);
  assignRow.setName(t.assignName);
  assignRow.addButton((b) => { b.setButtonText(t.assignBtn(null)); b.onClick(() => { void client.assignUnassigned(); }); });
  // SDK 0.2.3: importing this device's local progress is a separate explicit action (never part of connecting)
  const importRow = new Setting(containerEl);
  importRow.setName(t.importName);
  importRow.addButton((b) => { b.setButtonText(t.importBtn("")); b.onClick(() => { void client.importLocalProgress(); }); });
  const render = (s: SyncStatus) => {
    statusRow.setDesc(statusText(s, opts.lang));
    const show = s.unassigned > 0 && s.state !== "off";
    if (assignRow.settingEl) assignRow.settingEl.hidden = !show;
    const who = s.state === "signed-out" || s.state === "not-configured" || s.state === "platform-disabled" || s.state === "no-platform" ? null : s.username;
    assignRow.setDesc(t.assignDesc(s.unassigned, who, p));
    const btn = assignRow.settingEl?.querySelector("button");
    if (btn) { btn.textContent = t.assignBtn(who); btn.disabled = !who; }
    const canImport = s.importable > 0 && !!who && (s.state === "synced" || s.state === "pending" || s.state === "needs-link" || s.state === "error");
    if (importRow.settingEl) importRow.settingEl.hidden = !canImport;
    importRow.setDesc(canImport ? t.importDesc(s.importable, who, p) : s.importedAt ? t.importedAt(new Date(s.importedAt).toLocaleString(opts.lang ?? "en")) : "");
    const ib = importRow.settingEl?.querySelector("button");
    if (ib) { ib.textContent = t.importBtn(who ?? ""); ib.disabled = !canImport; }
  };
  render(client.getStatus());
  return client.on("status", render);
}
