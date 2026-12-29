// SDK 0.1.x -> 0.2.0 local data migration: play with the old SDK, keep an unsent queue, swap the SDK, restart, sync.
import { loadGame } from "./harness.mjs";
import { resetDb, makeServer, USERS } from "./pg-server.mjs";
import { fakePlatform } from "./fake-platform.mjs";
const which = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function load(root) {
  return which === "hv" ? loadGame(`${root}/src/obsigama/index.ts`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/u-hv-${root.split("/").pop()}.cjs`)
    : loadGame(`${root}/src/obsigama/index.js`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/u-mog-${root.split("/").pop()}.cjs`);
}
// OLD_ROOT = game copy with its vendored SDK 0.1.x, NEW_ROOT = copy with SDK 0.2.0
const oldMod = await load(process.env.OLD_ROOT);
const newMod = await load(process.env.NEW_ROOT);
resetDb("og_integ");
const server = makeServer("og_integ");
const plat = fakePlatform(server, { status: { userId: USERS.A, username: "Alice", accountKey: "srv:" + USERS.A } });
const files = new Map();
const adapter = { exists: async (p) => files.has(p), read: async (p) => files.get(p), write: async (p, d) => { files.set(p, d); } };
const pid = which === "hv" ? "vault-shards" : "good-old-games";
const plugin = { app: { plugins: { getPlugin: (x) => (x === "obsigama" ? { api: plat.api } : null) }, vault: { adapter } }, manifest: { id: pid, dir: "plugins/" + pid }, register() {} };
const data = { progress: { achievements: {}, stats: {}, lore: [] }, records: [] };
async function boot(mod) {
  if (which === "hv") { const g = await mod.HellvaultObsigama.init(plugin, data); return { client: g.client, run: async () => { g.recordActiveTime(60); data.progress.stats.kills = (data.progress.stats.kills || 0) + 5; g.endRun(data, "arena", { kills: 5, time: 60, completedWave: 1 }); await sleep(150); } }; }
  const c = await mod.initObsigama(plugin); return { client: c, run: async () => { mod.sendSession(c, "snake", { score: 10, ms: 60000, win: true }, []); await sleep(150); } };
}
const syncFile = () => JSON.parse([...files.entries()].find(([k]) => k.endsWith("obsigama-sync.json"))[1]);
const prof = () => { const p = server.profile(USERS.A, "Alice"); const g = (p.games || []).find((x) => x.game_id === (which === "hv" ? "hellvault" : "mini-old-games")); return `runs=${g?.runs} playtime=${g?.playtime_ms} ach=${g?.achievements} stats.runs=${g?.stats?.runs}`; };

let b = await boot(oldMod);
await b.client.setConnect(true); await sleep(200);
await b.run(); await b.run();               // 2 runs synced by 0.1.x
await sleep(200);
console.log("old SDK, 2 synced runs:      ", prof());
server.down = true;
await b.run();                               // 3rd run stays queued (offline)
await sleep(200);
b.client.destroy?.();
let st = syncFile();
console.log("old SDK, offline 3rd run:     queue =", st.queue.length, "local runs =", st.stats.runs, "| keys:", Object.keys(st).join(","));
// upgrade: SDK 0.2.0 loads the 0.1.x state file
server.down = false;
b = await boot(newMod);
await sleep(400);
st = syncFile();
console.log("after upgrade to 0.2.0:      ", prof(), "| queue =", st.queue.length, "local runs =", st.stats.runs, "files:", [...files.keys()].map((k) => k.split("/").pop()).join(","));
console.log("status after upgrade:", JSON.stringify(b.client.getStatus()));
console.log("queue:", JSON.stringify(syncFile().queue.map(e => [e.type, e.payload?.id ?? "", e.acct ?? null, e.sent ? "sent" : "", e.unassigned ? "unassigned" : ""])));
await b.client.syncNow(); await sleep(300);
console.log("after sync:                  ", prof(), "| queue =", syncFile().queue.length, JSON.stringify(b.client.getStatus()));
console.log("server log tail:", JSON.stringify(server.log.slice(-2).map(l => l.results)));
await b.run(); await sleep(300);
console.log("one more run on 0.2.0:       ", prof(), "| local runs =", syncFile().stats.runs);
const n = await b.client.assignUnassigned?.(); await sleep(300);
console.log("after explicit assignUnassigned:", prof(), "| assigned:", n, "| queue =", syncFile().queue.length, "unassigned =", b.client.getStatus().unassigned);
// resend: replay the same events again (server dedup)
const before = prof();
await b.client.syncNow(); await sleep(200);
console.log("sync again (no new events):  ", prof(), before === prof() ? "(unchanged)" : "(CHANGED)");
process.exit(0);
