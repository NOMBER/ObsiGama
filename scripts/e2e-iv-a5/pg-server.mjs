// Local test backend: applies submitted events to a scratch Postgres (schema v7) exactly as the hub's
// backend.ingest -> routeIngest does: ingest_batch_v2 first, plain ingest_batch when v2 is missing.
import { execFileSync } from "node:child_process";

const env = { ...process.env, PGHOST: process.env.PGHOST || "/tmp", PGPORT: process.env.PGPORT || "55432", PGUSER: "postgres" };
export const USERS = { A: "00000000-0000-0000-0000-00000000a001", B: "00000000-0000-0000-0000-00000000b002" };

export function sql(db, text) {
  return execFileSync("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", text], { env, encoding: "utf8" }).trim();
}
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";

export function resetDb(db) {
  const root = process.env.OG_ROOT || new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
  execFileSync("psql", ["-X", "-q", "-d", "postgres", "-c", `drop database if exists ${db}`, "-c", `create database ${db}`], { env });
  for (const f of ["supabase/tests/stub_supabase.sql"]) execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", `${root}/${f}`], { env, stdio: "ignore" });
  const migs = execFileSync("bash", ["-c", `ls ${root}/supabase/migrations/*.sql`], { encoding: "utf8" }).trim().split("\n");
  for (const f of migs) execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", f], { env, stdio: "ignore" });
  sql(db, `insert into auth.users (id, email, raw_user_meta_data) values ('${USERS.A}', 'a@x', '{"username":"Alice"}'), ('${USERS.B}', 'b@x', '{"username":"Bobby"}')`);
}

/** One server. log collects every batch the "hub" forwarded. */
export function makeServer(db) {
  const log = [];
  return {
    log,
    down: false,
    submit(user, gameId, manifestVersion, events, client) {
      if (this.down) throw new Error("network down");
      const as = `set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);`;
      const args = `${lit(gameId)}, ${manifestVersion}, ${lit(JSON.stringify(events))}::jsonb`;
      let out, fn = "ingest_batch_v2";
      try {
        out = sql(db, `${as} select public.ingest_batch_v2(${args}, ${lit(JSON.stringify(client ?? {}))}::jsonb);`);
      } catch (e) {
        fn = "ingest_batch";
        out = sql(db, `${as} select public.ingest_batch(${args});`);
      }
      const line = out.split("\n").filter((l) => l.startsWith("{")).pop();
      const res = JSON.parse(line);
      log.push({ user, gameId, fn, events: events.map((e) => ({ type: e.type, id: e.payload?.id, value: e.payload?.value, durationMs: e.payload?.durationMs, n: e.payload?.n })), results: res.results?.map((r) => r.status + (r.reason ? ":" + r.reason : "")) });
      return res;
    },
    profile(viewer, username) {
      const out = sql(db, `set role authenticated; select set_config('request.jwt.claim.sub', '${viewer}', false); select public.get_profile(${lit(username)});`);
      return JSON.parse(out.split("\n").filter((l) => l.startsWith("{")).pop());
    },
  };
}
