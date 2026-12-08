// Where the SDK keeps its local state. Default: a small JSON file next to the game's data.json,
// so it never fights with the game's own saveData() and is removed with the plugin.

export interface SdkStorage {
  load(): Promise<unknown>;
  save(data: unknown): Promise<void>;
}

/** Minimal shape of an Obsidian Plugin the SDK needs (duck-typed, so the SDK has no dependencies). */
export interface PluginLike {
  app: unknown;
  manifest: { id: string; dir?: string; name?: string };
  register?(cb: () => unknown): void;
  registerEvent?(ref: unknown): void;
}

export interface AdapterLike {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/**
 * Crash-safe JSON file: every save writes the backup copy (`<file>.bak`) first and the main file second, each with
 * an increasing `_seq`. If Obsidian quits in the middle of a write, at most one of the two files is broken, and
 * load() takes the newest valid one. Older SDKs read only the main file and ignore `_seq`.
 */
export function pluginFileStorage(plugin: PluginLike, fileName = "obsigama-sync.json"): SdkStorage {
  const app = plugin.app as { vault?: { adapter?: AdapterLike; configDir?: string } };
  const adapter = app.vault?.adapter;
  const configDir = app.vault?.configDir;
  const dir = plugin.manifest.dir ?? (configDir ? `${configDir}/plugins/${plugin.manifest.id}` : null);
  if (!adapter || !dir) return memoryStorage();
  return twoFileStorage(adapter, `${dir}/${fileName}`);
}

export function twoFileStorage(adapter: AdapterLike, path: string): SdkStorage {
  const bak = `${path}.bak`;
  let seq = 0;
  const readJson = async (p: string): Promise<Record<string, unknown> | null> => {
    try {
      if (!(await adapter.exists(p))) return null;
      const v = JSON.parse(await adapter.read(p)) as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null; // corrupt (e.g. a write interrupted by a crash)
    }
  };
  const seqOf = (v: Record<string, unknown> | null) => (v && typeof v._seq === "number" && Number.isFinite(v._seq) ? v._seq : 0);
  return {
    async load() {
      const [main, backup] = [await readJson(path), await readJson(bak)];
      const pick = main && backup ? (seqOf(backup) > seqOf(main) ? backup : main) : main ?? backup;
      seq = Math.max(seqOf(main), seqOf(backup));
      return pick;
    },
    async save(data) {
      seq++;
      const text = JSON.stringify(data && typeof data === "object" && !Array.isArray(data) ? { ...(data), _seq: seq } : data);
      await adapter.write(bak, text);
      await adapter.write(path, text);
    },
  };
}

export function memoryStorage(initial: unknown = null): SdkStorage & { data: unknown } {
  const st = {
    data: initial,
    async load() { return st.data; },
    async save(d: unknown) { st.data = JSON.parse(JSON.stringify(d)); },
  };
  return st;
}
