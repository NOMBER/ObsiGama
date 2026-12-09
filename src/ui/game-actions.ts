// Play / Install / Enable for a catalog game, through the Stage I safe helpers in plugin-host.ts.
import type { CatalogGame } from "../backend";
import { t } from "../i18n";
import {
  enablePlugin, executeCommand, installUrl, listPluginCommandIds, openUrl, resolveLaunchCommand, type CommandDir,
} from "../plugin-host";

type AppLike = object;

/** True when the game's own (or a well-known) start command ran. Otherwise its settings open with a hint. */
export function playGame(app: AppLike, g: CatalogGame, notify: (m: string) => void): boolean {
  const commands = (app as { commands?: CommandDir }).commands;
  const id = resolveLaunchCommand(g.plugin_id, g.launch_command, listPluginCommandIds(commands));
  if (id && executeCommand(commands, id)) return true;
  const setting = (app as { setting?: { open(): void; openTabById(id: string): void } }).setting;
  if (setting?.open && setting.openTabById) {
    setting.open();
    setting.openTabById(g.plugin_id);
    notify(t("play.settingsOpened", { name: g.name }));
    return false;
  }
  notify(t("play.failed", { name: g.name }));
  return false;
}

export function installGame(g: CatalogGame): void {
  openUrl(installUrl(g.plugin_id, !!g.in_store, g.repo_url));
}

export async function enableGame(app: AppLike, g: CatalogGame, notify: (m: string) => void): Promise<void> {
  await enablePlugin(app, g.plugin_id);
  notify(t("play.enabled", { name: g.name }));
}
