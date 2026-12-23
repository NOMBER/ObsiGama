// Account switch A -> B -> A and sign out, for one game and one SDK copy.
import { loadGame } from "./harness.mjs";
import { resetDb, makeServer, USERS } from "./pg-server.mjs";
import { fakePlatform } from "./fake-platform.mjs";
const [root, which] = [process.argv[2], process.argv[3]];
const mod = which === "hv" ? await loadGame(`${root}/src/obsigama/index.ts`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/a-hv-${root.split("/").pop()}.cjs`)
  : await loadGame(`${root}/src/obsigama/index.js`, `${process.env.OG_BUILD ?? "/tmp/og-integ-build"}/a-mog-${root.split("/").pop()}.cjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
resetDb("og_integ");
const server = makeServer("og_integ");
const key = (u) => "srv:" + u;
const plat = fakePlatform(server, { status: { userId: USERS.A, username: "Alice", accountKey: key(USERS.A) } });
const files = new Map();
const adapter = { exists: async (p) => files.has(p), read: async (p) => files.get(p), write: async (p, d) => { files.set(p, d); } };
const pid = which === "hv" ? "vault-shards" : "good-old-games";
const plugin = { app: { plugins: { getPlugin: (x) => (x === "obsigama" ? { api: plat.api } : null) }, vault: { adapter } }, manifest: { id: pid, dir: "plugins/" + pid }, register() {} };
const data = { progress: { achievements: {}, stats: {}, lore: [] }, records: [] };
let g, client;
if (which === "hv") { g = await mod.HellvaultObsigama.init(plugin, data); client = g.client; } else client = await mod.initObsigama(plugin);
const run = async () => { if (which === "hv") { g.recordActiveTime(60); g.endRun(data, "arena", { kills: 5, time: 60, completedWave: 1 }); } else mod.sendSession(client, "snake", { score: 10, ms: 60000, win: true }, []); await sleep(200); };
const who = (u) => { plat.st.userId = u; plat.st.username = u === USERS.A ? "Alice" : u === USERS.B ? "Bobby" : null; plat.st.accountKey = u ? key(u) : null; plat.st.signedIn = !!u; plat.changed(); };
const prof = (u, n) => { const p = server.profile(u, n); const x = (p.games || []).find((q) => q.game_id === (which === "hv" ? "hellvault" : "mini-old-games")); return `${n}: runs=${x?.runs ?? 0} playtime=${x?.playtime_ms ?? 0}`; };
const show = (label) => { const st = client.getStatus(); console.log(label.padEnd(40), prof(USERS.A, "Alice"), "|", prof(USERS.B, "Bobby"), `| queue=${st.pending} unassigned=${st.unassigned ?? "-"}`); };

await client.setConnect(true); await sleep(200);
await run(); await run(); await sleep(200); show("A: 2 runs");
who(USERS.B); await sleep(300); show("switched to B");
await run(); await sleep(200); show("B plays 1 run");
await client.syncNow(); await sleep(300); show("B sync now");
who(USERS.A); await sleep(300); show("switched back to A");
await client.syncNow(); await sleep(300); show("A sync now");
if (client.assignUnassigned) { await client.assignUnassigned(); await sleep(300); show("A assignUnassigned"); }
who(null); await sleep(200);
await run(); await sleep(200); show("signed out, 1 run");
who(USERS.A); await sleep(300); show("A signs in again");
await client.syncNow(); await sleep(200); show("A sync now");
if (client.assignUnassigned) { await client.assignUnassigned(); await sleep(300); show("A assignUnassigned"); }
console.log("server batches:", JSON.stringify(server.log.map((l) => (l.user === USERS.A ? "A" : "B") + "[" + l.events.map((e) => e.type + (e.id ? ":" + e.id + "=" + e.value : "")).join(",") + "]")));
process.exit(0);
