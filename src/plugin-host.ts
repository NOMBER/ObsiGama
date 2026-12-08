// Safe helpers around undocumented app.plugins, the community-plugin URI, and "Play".

export interface PluginInstallState {
  installed: boolean;
  enabled: boolean;
}

export interface CommandDir {
  listCommands?: () => { id: string; name?: string }[];
  executeCommandById?: (id: string) => boolean;
}

export interface PluginsDir {
  manifests?: Record<string, unknown>;
  enabledPlugins?: Set<string>;
  enablePluginAndSave?: (id: string) => Promise<unknown>;
}

export function pluginsDir(app: object): PluginsDir | undefined {
  return (app as { plugins?: PluginsDir }).plugins;
}

export function pluginState(app: object, pluginId: string): PluginInstallState {
  const p = pluginsDir(app);
  return {
    installed: !!p?.manifests?.[pluginId],
    enabled: !!p?.enabledPlugins?.has(pluginId),
  };
}

/** Official Obsidian URI that opens a plugin in the community directory. */
export function storePluginUri(pluginId: string): string {
  return `obsidian://show-plugin?id=${encodeURIComponent(pluginId)}`;
}

/** Install target: the store page when the game is listed there, otherwise the GitHub repo. */
export function installUrl(pluginId: string, inStore: boolean, repoUrl: string | null | undefined): string {
  if (inStore) return storePluginUri(pluginId);
  if (repoUrl) return repoUrl;
  return storePluginUri(pluginId);
}

/** Command names (after `pluginId:`) that are safe to run when the catalog names none, in order of preference. */
export const SAFE_LAUNCH_SUFFIXES = ["open", "play", "launch", "open-hub", "open-game", "start"] as const;

/**
 * Pick a command that starts the game. Only commands of this very plugin are ever run:
 * 1. `launchCommand` from the catalog, if it belongs to this plugin (`pluginId:<name>` or just `<name>`) and exists;
 * 2. otherwise `pluginId:open`, `:play`, `:launch`, `:open-hub`, `:open-game` or `:start`, if one exists;
 * 3. otherwise nothing (the hub opens the game's settings instead).
 * Before 1.2.0 a missing command fell back to the plugin's first command, which could be anything (e.g. "reset").
 */
export function resolveLaunchCommand(
  pluginId: string,
  launchCommand: string | null | undefined,
  commandIds: string[],
): string | null {
  if (!pluginId) return null;
  const prefix = pluginId + ":";
  const mine = new Set(commandIds.filter((id) => id.startsWith(prefix) && id.length > prefix.length));
  const lc = (launchCommand ?? "").trim();
  if (lc) {
    const full = lc.includes(":") ? lc : prefix + lc;
    if (full.startsWith(prefix) && mine.has(full)) return full;
  }
  for (const suffix of SAFE_LAUNCH_SUFFIXES) {
    if (mine.has(prefix + suffix)) return prefix + suffix;
  }
  return null;
}

export function listPluginCommandIds(commands: CommandDir | undefined): string[] {
  if (typeof commands?.listCommands !== "function") return [];
  try {
    return (commands.listCommands() ?? []).map((c) => c.id).filter(Boolean);
  } catch {
    return [];
  }
}

export function executeCommand(commands: CommandDir | undefined, id: string): boolean {
  return typeof commands?.executeCommandById === "function" && commands.executeCommandById(id) === true;
}

export async function enablePlugin(app: object, pluginId: string): Promise<void> {
  const fn = pluginsDir(app)?.enablePluginAndSave;
  if (typeof fn !== "function") {
    throw new Error("Enable this plugin in Settings → Community plugins.");
  }
  await fn.call(pluginsDir(app), pluginId);
}

export function openUrl(url: string): void {
  window.open(url);
}
