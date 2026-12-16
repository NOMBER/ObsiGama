// Loads what the dashboard and the library need, with the fewest requests: the catalog (cached 10 min) and, when
// online and signed in, the own profile (one get_profile, cached 60 s). Offline: cached catalog, the account's cached
// library ids and the games' local SDK files. A network error never empties the library.
import type { Profile } from "../backend";
import { isStale } from "../session-epoch";
import type { HubCtx } from "./context";
import { buildLibrary, type LibraryItem } from "./library-model";

export interface LibraryLoad {
  items: LibraryItem[];
  profile: Profile | null;
  /** catalog and library come from the device, not the server */
  offline: boolean;
  catalogAt: number | null;
  bundled: boolean;
  /** a request failed (the data shown is the offline copy) */
  error: unknown;
}

export async function loadLibrary(ctx: HubCtx): Promise<LibraryLoad> {
  const st = ctx.status();
  const cat = await ctx.data.catalogOrOffline();
  let error: unknown = cat.error;
  let profile: Profile | null = null;
  let ownedIds: string[] = [];
  if (st.signedIn && st.accountKey) {
    if (!cat.offline) {
      try { profile = await ctx.data.myProfile(); } catch (e) { if (isStale(e)) throw e; error = e; }
    }
    if (!profile) ownedIds = ctx.data.cachedOwnedIds(st.accountKey);
  }
  const progress = await ctx.data.localProgress(cat.games, (pid) => ctx.pluginState(pid).installed);
  const items = buildLibrary({
    catalog: cat.games,
    profileGames: profile?.games ?? null,
    ownedIds,
    state: (pid) => ctx.pluginState(pid),
    progress,
    prefs: ctx.prefs.scope(ctx.scopeKey()),
    linked: (id) => ctx.isLinked(id),
  });
  return { items, profile, offline: cat.offline || !!error, catalogAt: cat.at, bundled: cat.bundled, error };
}
