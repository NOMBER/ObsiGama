// Stage IV-A.5F — one end-to-end acceptance run across ObsiGama (server v7 on isolated local Postgres, synthetic users),
// HELLVAULT and Mini Old Games (their real OBSIGAMA glue + vendored SDK 0.2.2, bundled with an "obsidian" stub).
// Headless only: no real Obsidian. Usage: node e2e.mjs [--json out.json]
import { loadGame } from "./harness.mjs";
import { resetDb, makeServer, USERS, sql } from "./pg-server.mjs";
import { fakePlatform } from "./fake-platform.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";

const HV = process.env.HV_ROOT || new URL("../../../HELLVAULT", import.meta.url).pathname;
const MOG = process.env.MOG_ROOT || new URL("../../../Mini-Old-Games", import.meta.url).pathname;
const OG = process.env.OG_ROOT || new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const DB = "og_e2e";
const hv = await loadGame(`${HV}/src/obsigama/index.ts`, new URL("./build/", import.meta.url).pathname + "e2e-hv.cjs");
const mog = await loadGame(`${MOG}/src/obsigama/index.js`, new URL("./build/", import.meta.url).pathname + "e2e-mog.cjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const key = (u) => "srv:" + u;

function vault() {
  const files = new Map();
  const v = { files, fail: null, adapter: {
    exists: async (p) => files.has(p),
    read: async (p) => { if (!files.has(p)) throw new Error("ENOENT " + p); return files.get(p); },
    write: async (p, d) => { if (v.fail && v.fail(p)) throw new Error("EIO " + p); files.set(p, d); },
    remove: async (p) => { files.delete(p); } } };
  return v;
}
function pluginFor(v, id, plat) {
  return { app: { plugins: { getPlugin: (x) => (x === "obsigama" && plat && plat.api ? { api: plat.api } : null) }, vault: { adapter: v.adapter } }, manifest: { id, dir: "plugins/" + id }, register() {} };
}
const hvData = (stats = {}, ach = {}) => ({ progress: { achievements: ach, stats, lore: [] }, records: [] });
async function bootHv(v, plat, data) { const g = await hv.HellvaultObsigama.init(pluginFor(v, "vault-shards", plat), data); await g.recovery; return g; }
async function bootMog(v, plat) { return mog.initObsigama(pluginFor(v, "good-old-games", plat)); }
function profileGame(server, viewer, name, gid) { const p = server.profile(viewer, name); return (p.games || []).find((g) => g.game_id === gid) || null; }
const who = (plat, u) => { plat.st.userId = u; plat.st.username = u === USERS.A ? "Alice" : u === USERS.B ? "Bobby" : null; plat.st.accountKey = u ? key(u) : null; plat.st.signedIn = !!u; plat.changed(); };
const IMPORT_HUB = { features: ["batched-events", "link-choices"], choose: (req) => ({ importLocal: req.intent === "import", assignUnassigned: false }) };
function fresh(extra = {}) { resetDb(DB); const server = makeServer(DB); const plat = fakePlatform(server, { ...extra, status: { userId: USERS.A, username: "Alice", accountKey: key(USERS.A) } }); return { server, plat }; }
async function hvRun(g, d, id, sec = 60, kills = 5) { g.viewRun("arena", null, false, id); g.recordActiveTime(sec); d.progress.stats.kills = (d.progress.stats.kills || 0) + kills; return g.endRun(d, "arena", { kills, time: sec, completedWave: 1, runId: id }); }
const sessionsOf = (u, gid) => Number(sql(DB, `select count(*) from public.play_sessions where user_id='${u}' and game_id='${gid}'`) || 0);

async function scenario(n, name, expected, fn, kind = "postgres") {
  const t0 = Date.now();
  try { const detail = await fn(); results.push({ n, name, expected, ok: true, detail, kind, ms: Date.now() - t0 }); }
  catch (e) { results.push({ n, name, expected, ok: false, detail: String(e && e.message || e), kind, ms: Date.now() - t0 }); }
}
function check(c, msg) { if (!c) throw new Error(msg); }

// sessions table name check (v7)
await scenario(1, "Новый пользователь", "Отсутствует чужая статистика", async () => {
  const { server, plat } = fresh(); const v = vault(); const c = await bootMog(v, plat); await c.setConnect(true); await sleep(50);
  await mog.sendSession(c, "snake", { score: 10, ms: 60000, win: true }, []); await c.syncNow(); await sleep(50);
  const pb = server.profile(USERS.B, "Bobby");
  check((pb.games || []).length === 0 && pb.counts.runs === 0, "B sees foreign data: " + JSON.stringify(pb.counts));
  const v2 = vault(); who(plat, USERS.B); const c2 = await bootMog(v2, plat); check(c2.getStatus().pending === 0, "new vault has a queue");
  return `B: games=${(pb.games || []).length} runs=${pb.counts.runs}; A runs=${profileGame(server, USERS.A, "Alice", "mini-old-games").runs}`;
});

await scenario(2, "Импорт старого сохранения", "Существующие данные сохранены", async () => {
  // SDK 0.2.3: allowing the game does not upload the old save; the player imports it explicitly
  const { server, plat } = fresh(IMPORT_HUB); const v = vault(); const d = hvData({ kills: 120, deaths: 4 }, { first_blood: 1 }); const before = JSON.stringify(d);
  const g = await bootHv(v, plat, d); await g.client.setConnect(true); await g.client.syncNow(); await sleep(50);
  check(!profileGame(server, USERS.A, "Alice", "hellvault"), "old save uploaded without the import choice");
  check(await g.client.importLocalProgress() === true, "import refused"); await g.client.syncNow(); await sleep(50);
  const pg = profileGame(server, USERS.A, "Alice", "hellvault");
  check(JSON.stringify(d) === before, "local data changed"); check(pg && pg.stats && pg.stats.kills === 120, "server kills " + JSON.stringify(pg && pg.stats));
  return `not uploaded on consent; after explicit import: server kills=${pg.stats.kills}, local data unchanged, sessions=${sessionsOf(USERS.A, "hellvault")}`;
});

await scenario(3, "Повторный импорт", "Нет удвоения результатов", async () => {
  const { server, plat } = fresh(IMPORT_HUB); const v = vault(); const d = hvData({ kills: 120 });
  let g = await bootHv(v, plat, d); await g.client.setConnect(true); await g.client.importLocalProgress(); await g.client.syncNow(); await sleep(30); g.client.destroy();
  for (let i = 0; i < 3; i++) { g = await bootHv(v, plat, d); await g.client.syncNow(); await sleep(30); g.client.destroy(); }
  const v2 = vault(); g = await bootHv(v2, plat, d); await g.client.setConnect(true); await g.client.importLocalProgress(); await g.client.syncNow(); await sleep(30); // same save in a second vault
  const pg = profileGame(server, USERS.A, "Alice", "hellvault");
  check(pg.stats.kills === 120, "kills " + pg.stats.kills);
  return `import + 4 restarts + import again from a second vault: kills=${pg.stats.kills}`;
});

await scenario(4, "Два одинаковых забега", "Учитываются как два разных забега", async () => {
  const { server, plat } = fresh(); const v = vault(); const c = await bootMog(v, plat); await c.setConnect(true);
  await mog.sendSession(c, "snake", { score: 10, ms: 60000, win: true }, []); await mog.sendSession(c, "snake", { score: 10, ms: 60000, win: true }, []);
  await c.syncNow(); await sleep(30);
  const vh = vault(); const d = hvData(); const g = await bootHv(vh, plat, d); await g.client.setConnect(true);
  await hvRun(g, d, "run-1"); await hvRun(g, d, "run-2"); await g.client.syncNow(); await sleep(30);
  const m = profileGame(server, USERS.A, "Alice", "mini-old-games"), h = profileGame(server, USERS.A, "Alice", "hellvault");
  check(m.runs === 2 && h.runs === 2, `runs mog=${m.runs} hv=${h.runs}`);
  return `MOG runs=${m.runs}, sessions=${sessionsOf(USERS.A, "mini-old-games")}; HELLVAULT runs=${h.runs}`;
});

await scenario(5, "Продолжение HELLVAULT после перезапуска", "Один завершённый забег", async () => {
  const { server, plat } = fresh(); const v = vault(); const d = hvData(); let g = await bootHv(v, plat, d); await g.client.setConnect(true);
  g.viewRun("story", null, false, "s1"); g.recordActiveTime(40); g.flushActiveTime(); await sleep(30); g.client.destroy();
  g = await bootHv(v, plat, d); g.viewRun("story", null, true); g.viewRun("story", { runId: "s1", mode: "story", time: 40 }, false, "s1");
  g.recordActiveTime(30); await g.endRun(d, "story", { kills: 3, time: 70, runId: "s1" });
  check(await g.endRun(d, "story", { kills: 3, time: 70, runId: "s1" }) === false, "second endRun counted");
  await g.client.syncNow(); await sleep(30); g.client.destroy();
  g = await bootHv(v, plat, d); g.viewRun("story", { runId: "s1", mode: "story", time: 70, won: true }, false, "s1"); await g.client.syncNow(); await sleep(30);
  const pg = profileGame(server, USERS.A, "Alice", "hellvault");
  check(pg.runs === 1 && sessionsOf(USERS.A, "hellvault") === 1, `runs=${pg.runs} sessions=${sessionsOf(USERS.A, "hellvault")}`);
  return `runs=${pg.runs}, sessions=${sessionsOf(USERS.A, "hellvault")}, playtime_ms=${pg.playtime_ms}`;
});

await scenario(6, "Игра офлайн", "Результат сохраняется локально", async () => {
  const { server, plat } = fresh(); const v = vault(); const c = await bootMog(v, plat); await c.setConnect(true); server.down = true;
  const ok = await mog.sendSession(c, "tetris", { score: 500, ms: 30000 }, []); await c.syncNow().catch(() => {}); await sleep(30);
  const st = JSON.parse(v.files.get("plugins/good-old-games/obsigama-sync.json"));
  check(ok === true && st.queue.length > 0, "not saved locally"); check(!profileGame(server, USERS.A, "Alice", "mini-old-games")?.runs, "reached server while down");
  globalThis.__off = { server, plat, v, c };
  return `endRun saved=${ok}, local queue=${st.queue.length}, server: nothing`;
});

await scenario(7, "Возвращение сети", "Результат синхронизируется один раз", async () => {
  const { server, v, c } = globalThis.__off; server.down = false;
  await c.syncNow(); await c.syncNow(); await c.syncNow(); await sleep(30);
  const m = profileGame(server, USERS.A, "Alice", "mini-old-games");
  check(m.runs === 1 && c.getStatus().pending === 0, `runs=${m.runs} pending=${c.getStatus().pending}`);
  void v; return `after 3× sync: runs=${m.runs}, sessions=${sessionsOf(USERS.A, "mini-old-games")}, queue=0`;
});

await scenario(8, "Ошибка записи журнала HELLVAULT", "Результат не отправляется до сохранения", async () => {
  const { server, plat } = fresh(); const v = vault(); const d = hvData(); const g = await bootHv(v, plat, d); await g.client.setConnect(true); await sleep(20);
  const n0 = plat.api.submits.length;
  v.fail = (p) => p.includes("obsigama-runs.json");
  const r = await hvRun(g, d, "j1"); await g.client.syncNow(); await sleep(50);
  const sent = plat.api.submits.slice(n0).some((s) => s.events.some((e) => e.startsWith("session")));
  check(r === false && !sent && !profileGame(server, USERS.A, "Alice", "hellvault")?.runs, `endRun=${r} sent=${sent}`);
  v.fail = null; await sleep(10);
  // retried by the plugin (next save / retry); trigger a journal write path
  g.flushPartial(d); await sleep(80); await g.client.syncNow(); await sleep(50); // closing the view retries the journal write
  const pg = profileGame(server, USERS.A, "Alice", "hellvault");
  check(pg && pg.runs === 1, "after recovery runs=" + (pg && pg.runs));
  return `while journal fails: nothing sent; after the disk recovers: runs=${pg.runs} (once)`;
});

await scenario(9, "Ошибка записи SDK", "Результат остаётся доступен для повтора", async () => {
  const { server, plat } = fresh(); const v = vault(); let c = await bootMog(v, plat); await c.setConnect(true); await sleep(20);
  v.fail = (p) => p.endsWith("obsigama-sync.json") || p.endsWith("obsigama-sync.json.bak"); server.down = true;
  const ok = await mog.sendSession(c, "snake", { score: 7, ms: 20000 }, []); await sleep(30);
  const pend = mog.pendingSessions(c); c.destroy(); await sleep(20); v.fail = null; server.down = false;
  c = await bootMog(v, plat); await c.syncNow(); await sleep(30);
  const m = profileGame(server, USERS.A, "Alice", "mini-old-games");
  check(ok === false && pend === 1 && m && m.runs === 1 && mog.pendingSessions(c) === 0, `ok=${ok} pend=${pend} runs=${m && m.runs}`);
  return `SDK write failed → kept in session journal (${pend}); after restart: runs=${m.runs}, sessions=${sessionsOf(USERS.A, "mini-old-games")}`;
});

await scenario(10, "Потерянное подтверждение сервера", "Нет дубликатов", async () => {
  const { server, plat } = fresh(); const v = vault(); const c = await bootMog(v, plat); await c.setConnect(true); await sleep(20);
  const real = server.submit.bind(server); let lose = 1;
  server.submit = (...a) => { const r = real(...a); if (lose-- > 0) throw new Error("connection reset after commit"); return r; };
  await mog.sendSession(c, "snake", { score: 9, ms: 10000, win: true }, []); await c.syncNow().catch(() => {}); await sleep(20);
  await c.syncNow(); await sleep(20);
  const m = profileGame(server, USERS.A, "Alice", "mini-old-games"); const last = server.log[server.log.length - 1];
  check(m.runs === 1 && sessionsOf(USERS.A, "mini-old-games") === 1, `runs=${m.runs}`);
  return `answer lost once, resent: runs=${m.runs}, sessions=1, resend results=${(last.results || []).join(",")}`;
});

await scenario(11, "Переключение A → B", "Данные не переносятся без согласия", async () => {
  const { server, plat } = fresh(); const v = vault(); const c = await bootMog(v, plat); await c.setConnect(true); server.down = true;
  await mog.sendSession(c, "snake", { score: 5, ms: 30000 }, []); await mog.sendSession(c, "snake", { score: 6, ms: 30000 }, []);
  server.down = false; who(plat, USERS.B); await sleep(30); await c.syncNow(); await sleep(30);
  const b = profileGame(server, USERS.B, "Bobby", "mini-old-games");
  check(!b || !b.runs, "B got A's runs: " + JSON.stringify(b));
  globalThis.__ab = { server, plat, v, c };
  return `B after switch: runs=${b ? b.runs : 0} (A's 2 queued runs not sent to B); consent for B asked=${plat.links.has(USERS.B + "|mini-old-games")}`;
});

await scenario(12, "Возвращение в аккаунт A", "Его очередь обрабатывается корректно", async () => {
  const { server, plat, c } = globalThis.__ab; who(plat, USERS.A); await sleep(30); await c.syncNow(); await sleep(30);
  const a = profileGame(server, USERS.A, "Alice", "mini-old-games"), b = profileGame(server, USERS.B, "Bobby", "mini-old-games");
  check(a && a.runs === 2 && (!b || !b.runs), `A=${a && a.runs} B=${b && b.runs}`);
  return `A runs=${a.runs}, B runs=${b ? b.runs : 0}, queue=${c.getStatus().pending}`;
});

// Kill Log (local only; no server)
const killSrc = readFileSync(`${HV}/src/killlog.js`, "utf8");
const kctx = vm.createContext({ console: { ...console, warn() {} }, setTimeout, clearTimeout, Date, Math, JSON });
vm.runInContext(killSrc + "\nthis.HV_KILLS = HV_KILLS;", kctx);
const K = kctx.HV_KILLS;
function memAdapter() { const files = new Map(); return { files, async exists(p) { return files.has(p) || [...files.keys()].some((k) => k.startsWith(p + "/")); }, async read(p) { if (!files.has(p)) throw new Error("ENOENT"); return files.get(p); }, async write(p, t) { files.set(p, t); }, async remove(p) { files.delete(p); }, async mkdir() {} }; }
const kill = (i) => ({ type: ["quill", "orphan", "glitch", "spam"][i % 4], noteName: "Note " + (i % 50), notePath: "N/Note " + (i % 50) + ".md", player: "@p", mode: ["story", "linear", "arena"][i % 3], time: i % 600, at: Date.UTC(2025, 0, 1) + i * 60000 });
const kopts = { setTimer: () => null, clearTimer: () => {} };
let killBench = null;
await scenario(13, "100 000 записей Kill Log", "История доступна без существенных зависаний", async () => {
  const a = memAdapter(); let k = await new K.KillArchive(a, "v", kopts).open();
  for (let i = 0; i < 100000; i++) k.add(kill(i)); await k.flush();
  let t = performance.now(); k = await new K.KillArchive(a, "v", kopts).open(); const all = await k.all(); const openMs = performance.now() - t; check(all.length === 100000, "all " + all.length);
  t = performance.now(); const q = K.query(all, { text: "Note 7", mode: "arena" }); const searchMs = performance.now() - t;
  t = performance.now(); k.add(kill(100001)); await k.flush(); const flushMs = performance.now() - t;
  check(k.count() === 100001, "count " + k.count()); check(openMs < 2000 && searchMs < 500, `slow open=${openMs} search=${searchMs}`);
  killBench = { openMs, searchMs, flushMs, files: a.files.size, matches: q.total ?? q.rows?.length };
  return `open ${openMs.toFixed(0)} ms, search ${searchMs.toFixed(1)} ms, add+flush ${flushMs.toFixed(1)} ms, files ${a.files.size}`;
}, "headless");

await scenario(14, "Очистка Kill Log", "Достижения и общая статистика не затронуты", async () => {
  const { server, plat } = fresh(); const v = vault(); const d = hvData(); const g = await bootHv(v, plat, d); await g.client.setConnect(true);
  await hvRun(g, d, "k1", 60, 25); await g.client.syncNow(); await sleep(30);
  const a = memAdapter(); const k = await new K.KillArchive(a, "v", kopts).open(); for (let i = 0; i < 25; i++) k.add(kill(i)); await k.flush();
  const before = JSON.stringify(d.progress), srv = JSON.stringify(profileGame(server, USERS.A, "Alice", "hellvault").stats), submits = plat.api.submits.length;
  await k.clear({}); await g.client.syncNow(); await sleep(30);
  const after = profileGame(server, USERS.A, "Alice", "hellvault");
  check(k.count() === 0 && JSON.stringify(d.progress) === before && JSON.stringify(after.stats) === srv, "something else changed");
  return `kill log 25 → 0; local progress and server stats unchanged (kills=${after.stats.kills}); new requests=${plat.api.submits.length - submits}`;
});

function runNode(cwd, file) { try { const out = execFileSync("node", [file], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000 }); return { ok: true, out }; } catch (e) { return { ok: false, out: String(e.stdout || "") + String(e.stderr || "") }; } }
await scenario(15, "Все 12 мини-игр", "Запуск и стандартное завершение работают", async () => {
  const r = runNode(MOG, "test/integration/test14.js"); const r2 = runNode(MOG, "test/integration/test.js");
  check(r.ok && r2.ok, (r.out + r2.out).split("\n").filter((l) => /FAIL|Error/.test(l)).slice(0, 3).join(" | "));
  const games = readdirSync(`${MOG}/src/games`).filter((x) => statSync(`${MOG}/src/games/${x}`).isDirectory());
  return `${games.length} games: test.js + test14.js (jsdom, mock Obsidian) passed`;
}, "headless");

await scenario(16, "Все 67 достижений MOG", "Условия и идентификаторы согласованы", async () => {
  const r = runNode(MOG, "test/integration/test17.js"); check(r.ok, r.out.split("\n").slice(-3).join(" | "));
  resetDb(DB);
  const man = JSON.parse(readFileSync(`${MOG}/src/obsigama/obsigama-manifest.json`, "utf8"));
  const rows = JSON.parse(sql(DB, `select coalesce(json_agg(json_build_object('id', ach_id, 'name', name, 'description', description, 'rule', rule) order by ach_id), '[]') from public.achievements where game_id='mini-old-games'`));
  const byId = new Map(rows.map((x) => [x.id, x]));
  const diff = man.achievements.filter((a) => { const s = byId.get(a.id); return !s || s.name !== a.name || (s.description ?? null) !== (a.description ?? null) || JSON.stringify(s.rule) !== JSON.stringify(a.rule); }).map((a) => a.id);
  check(rows.length === 67 && man.achievements.length === 67 && diff.length === 0, `server=${rows.length} manifest=${man.achievements.length} differ=${diff.join(",")}`);
  return `engine = SDK manifest = server (Postgres v7 seed): 67/67 ids, names, descriptions, claim rules`;
});

await scenario(17, "Очистка локальных данных", "Поведение документировано, нет скрытого сброса сервера", async () => {
  const { server, plat } = fresh(); let v = vault(); let c = await bootMog(v, plat); await c.setConnect(true);
  await mog.sendSession(c, "snake", { score: 10, ms: 60000, win: true }, []); await c.syncNow(); await sleep(30); c.destroy();
  const before = profileGame(server, USERS.A, "Alice", "mini-old-games");
  v = vault(); c = await bootMog(v, plat); await c.setConnect(true); await c.syncNow(); await sleep(30); // local files gone
  const after = profileGame(server, USERS.A, "Alice", "mini-old-games");
  check(after.runs === before.runs && JSON.stringify(after.stats) === JSON.stringify(before.stats), "server changed");
  return `local files deleted → server keeps runs=${after.runs}, stats unchanged (totals never go down)`;
});

await scenario(18, "Обновление трёх плагинов", "Нет несовместимости версий", async () => {
  const h = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
  const files = ["client.ts", "state.ts", "queue.ts", "protocol.ts", "storage.ts", "manifest.ts", "settings-ui.ts", "index.ts"];
  const bad = files.filter((f) => { const o = h(`${OG}/packages/sdk/src/${f}`); return o !== h(`${HV}/src/obsigama/sdk/${f}`) || o !== h(`${MOG}/src/obsigama/sdk/${f}`); });
  const ver = readFileSync(`${OG}/packages/sdk/src/protocol.ts`, "utf8").match(/SDK_VERSION = "([^"]+)"/)[1];
  check(!bad.length, "SDK copies differ: " + bad.join(","));
  // load orders: game before hub, hub disabled, no hub at all
  const { server, plat } = fresh(); const v = vault(); const saved = plat.api; plat.api = null;
  const c = await bootMog(v, plat); await c.setConnect(true); await mog.sendSession(c, "snake", { score: 3, ms: 9000 }, []); await sleep(20);
  const queued = c.getStatus().pending; plat.api = saved; await c.syncNow(); await sleep(30);
  const m = profileGame(server, USERS.A, "Alice", "mini-old-games");
  const v2 = vault(); const g = await bootHv(v2, null, hvData()); const r = await hvRun(g, hvData(), "nohub"); // no ObsiGama installed
  check(queued > 0 && m && m.runs === 1 && r === true, `queued=${queued} runs=${m && m.runs} hv=${r}`);
  return `SDK ${ver} identical in ObsiGama / HELLVAULT / MOG (${files.length} files); game loaded before the hub: queued ${queued}, delivered once; HELLVAULT without ObsiGama: run saved locally`;
});

const pad = (s, n) => (s + " ".repeat(n)).slice(0, n);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${pad(String(r.n), 3)}${pad(r.name, 42)} [${r.kind}] ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} scenario(s) FAILED` : `all ${results.length} scenarios passed`);
const j = process.argv.indexOf("--json"); if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify({ results, killBench }, null, 2));
process.exit(failed ? 1 : 0);
