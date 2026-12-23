// The hub as a game sees it (PlatformAPI, protocol 1). Records submits; forwards to the local test server.
export function fakePlatform(server, o = {}) {
  const st = { enabled: true, configured: true, signedIn: true, userId: null, username: null, accountKey: null, ...o.status };
  const links = new Set();
  const listeners = new Set();
  const api = {
    protocol: 1, platformName: "ObsiGama",
    features: o.features ?? ["batched-events"],
    submits: [], linkRequests: [],
    getStatus: () => ({ ...st }),
    onStatusChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    isLinked: (gameId) => links.has(st.userId + "|" + gameId),
    requestLink: async (req) => { api.linkRequests.push({ user: st.userId, intent: req.intent, importLocal: req.importLocal, unassigned: req.unassigned, importable: req.importable }); const ch = o.choose ? o.choose(req, st) : null; if (ch === "deny") return { ok: false, error: "denied" }; links.add(st.userId + "|" + req.gameId); return ch ? { ok: true, userId: st.userId, ...ch } : { ok: true, userId: st.userId }; },
    unlink: () => {},
    submit: async (req) => {
      api.submits.push({ user: st.userId, events: req.events.map((e) => e.type + (e.payload?.id ? ":" + e.payload.id : "")) });
      if (!st.signedIn) return { ok: false, error: "signed-out" };
      try {
        const r = server.submit(st.userId, req.gameId, req.manifestVersion, req.events, { sdk: req.sdk });
        return { ok: true, results: r.results ?? [], unlocked: r.unlocked ?? [], badges: r.badges ?? [], stats: r.stats ?? {} };
      } catch (e) { return { ok: false, error: "network", message: String(e.message) }; }
    },
    openHub: () => {},
  };
  return { api, st, links, changed: () => listeners.forEach((cb) => cb()) };
}
