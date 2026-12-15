// usage: node scenarios.mjs <gameRoot> <hv|mog>
import { loadGame } from "./harness.mjs";
import { resetDb, makeServer, USERS } from "./pg-server.mjs";
import { fakePlatform } from "./fake-platform.mjs";

const [root, which] = [process.argv[2], process.argv[3]];
const tag = root.split("/").pop();
const mod = which === "hv"
  ? await loadGame(`${root}/src/obsigama/index.ts`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/hv-${tag}.cjs`)
  : await loadGame(`${root}/src/obsigama/index.js`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/mog-${tag}.cjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DB = "og_integ";

function vault() {
  const files = new Map();
  return { files, adapter: { exists: async (p) => files.has(p), read: async (p) => files.get(p), write: async (p, d) => { files.set(p, d); }, remove: async (p) => { files.delete(p); } } };
}
function pluginFor(v, id, plat) {
  return { app: { plugins: { getPlugin: (x) => (x === "obsigama" ? { api: plat.api } : null) }, vault: { adapter: v.adapter } }, manifest: { id, dir: "plugins/" + id }, register() {} };
}

async function boot(v, plat) {
  if (which === "hv") {
    const data = v.data ?? (v.data = { progress: { achievements: {}, stats: {}, lore: [] }, records: [] });
    const g = await mod.HellvaultObsigama.init(pluginFor(v, "vault-shards", plat), data);
    return { client: g.client, g, data,
      run: async (sec = 60) => { g.recordActiveTime(sec); data.progress.stats.kills = (data.progress.stats.kills || 0) + 5; g.endRun(data, "arena", { kills: 5, time: sec, completedWave: 1 }); await sleep(150); },
      quitMidRun: async (sec = 30) => { g.recordActiveTime(sec); data.progress.stats.kills = (data.progress.stats.kills || 0) + 2; g.flushPartial(data); await sleep(50); } };
  }
  const client = await mod.initObsigama(pluginFor(v, "good-old-games", plat));
  return { client, run: async (sec = 60) => { mod.sendSession(client, "snake", { score: 10, ms: sec * 1000, win: true }, []); await sleep(150); },
    quitMidRun: async (sec = 30) => { mod.sendSession(client, "snake", { score: 3, ms: sec * 1000, win: false }, []); await sleep(150); } };
}

function report(name, server, v, game) {
  const p = server.profile(USERS.A, "Alice");
  const gid = which === "hv" ? "hellvault" : "mini-old-games";
  const g = (p.games || []).find((x) => x.game_id === gid);
  const sync = [...v.files.entries()].find(([k]) => k.endsWith("obsigama-sync.json"));
  const st = sync ? JSON.parse(sync[1]) : null;
  console.log(`${name.padEnd(44)} profile: runs=${g?.runs ?? "-"} playtime_ms=${g?.playtime_ms ?? "-"} last_played=${g?.last_played_at ? "set" : "null"} ach=${g?.achievements ?? "-"} stats.runs=${g?.stats?.runs ?? "-"} stats.playtime=${g?.stats?.playtime_ms ?? "-"} | local sdk: runs=${st?.stats?.runs ?? "-"} playtime=${st?.stats?.playtime_ms ?? "-"} queue=${st?.queue?.length ?? "-"} connect=${st?.connect}`);
}

async function scenario(name, fn) {
  resetDb(DB);
  const server = makeServer(DB);
  const plat = fakePlatform(server, { status: { userId: USERS.A, username: "Alice", accountKey: "srv:" + USERS.A } });
  const v = vault();
  try { await fn({ server, plat, v }); } catch (e) { console.log(name, "ERROR", e.message); }
}

const S = {};
S["1 connected, one finished run"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await b.run(); await sleep(200); report("1 connected, one finished run", server, v);
};
S["2 connect AFTER playing 2 runs (toggle off)"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.run(); await b.run(); await b.client.setConnect(true); await sleep(300); report("2 connect AFTER playing 2 runs", server, v);
};
S["3 connected, offline 2 runs, back online"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100);
  server.down = true; await b.run(); await b.run(); server.down = false;
  await b.client.syncNow(); await sleep(300); report("3 offline 2 runs then sync", server, v);
};
S["4 connected, hub absent while playing, restart with hub"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100);
  b.client.destroy?.();
  // hub missing: platform returns null
  const saved = plat.api; plat.api = null;
  const b2 = await boot(v, plat); await b2.run(); await b2.run();
  plat.api = saved;
  const b3 = await boot(v, plat); await sleep(300); await b3.client.syncNow(); await sleep(300); report("4 hub absent, then restart", server, v);
};
S["5 quit mid-run only"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100); await b.quitMidRun(45); await b.client.syncNow(); await sleep(300); report("5 quit mid-run only", server, v);
};
S["6 signed out while playing, sign in later"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100);
  plat.st.signedIn = false; plat.st.userId = null; plat.changed();
  await b.run(); await b.run();
  plat.st.signedIn = true; plat.st.userId = USERS.A; plat.changed();
  await b.client.syncNow(); await sleep(300); report("6 signed out while playing", server, v);
};
S["7 restart between run and sync (queue unsent)"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100);
  server.down = true; await b.run(); await b.run();
  b.client.destroy?.(); server.down = false;
  const b2 = await boot(v, plat); await sleep(300); await b2.client.syncNow(); await sleep(300); report("7 restart with unsent queue", server, v);
};
S["8 connected, run, then Obsidian restart (init importTotals)"] = async ({ server, plat, v }) => {
  const b = await boot(v, plat); await b.client.setConnect(true); await sleep(100); await b.run();
  b.client.destroy?.();
  const b2 = await boot(v, plat); await sleep(300); await b2.run(); await sleep(200); report("8 restart between runs", server, v);
};

const only = process.argv[4];
for (const [n, fn] of Object.entries(S)) if (!only || n.startsWith(only)) await scenario(n, fn);
process.exit(0);
