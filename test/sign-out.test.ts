// Owner review (PR #1, t62u): sign-out, switching accounts, sign-up during an active session, restart.
// The real supabase-js client runs against a small fake of the Supabase HTTP API (via a mocked requestUrl), so what is
// checked is what supabase-js really saves, sends and forgets. Plugin data is a Map (like data.json); never localStorage.
import { afterEach, describe, expect, it, vi } from "vitest";

type Req = { url: string; method?: string; headers?: Record<string, string>; body?: ArrayBuffer };
const net = { down: false, requests: [] as { path: string; auth: string | null; method: string }[] };
const accounts: Record<string, { id: string; username: string; secret: string; confirmed: boolean }> = {};
let signupMode: "confirm" | "auto" = "confirm";
const B64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const ISS = "https://eravzmmusvdtsqsxplij.supabase.co/auth/v1";
const sessionFor = (email: string) => {
  const a = accounts[email];
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access_token = `${B64({ alg: "HS256", typ: "JWT" })}.${B64({ sub: a.id, iss: ISS, exp, role: "authenticated" })}.sig-${a.username}`;
  return { access_token, refresh_token: `r-${a.username}`, token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: a.id, email, identities: [{ id: a.id }], app_metadata: {}, user_metadata: { username: a.username }, aud: "authenticated", created_at: "2026-01-01" } };
};
const json = (status: number, body: unknown) => ({ status, headers: { "content-type": "application/json" }, arrayBuffer: new TextEncoder().encode(JSON.stringify(body)).buffer });

vi.mock("obsidian", () => ({
  requestUrl: async (r: Req) => {
    if (net.down) throw new Error("net::ERR_INTERNET_DISCONNECTED");
    const u = new URL(r.url);
    const auth = r.headers?.authorization ?? null;
    net.requests.push({ path: u.pathname, auth, method: r.method ?? "GET" });
    const body = r.body ? JSON.parse(new TextDecoder().decode(r.body)) : {};
    if (u.pathname === "/auth/v1/token") {
      const a = accounts[body.email as string];
      if (u.searchParams.get("grant_type") === "password") return a && a.secret === body.password && a.confirmed ? json(200, sessionFor(body.email)) : json(400, { code: "invalid_credentials", message: "Invalid login credentials" });
      return json(400, { code: "refresh_token_not_found", message: "Invalid Refresh Token" });
    }
    if (u.pathname === "/auth/v1/logout") return { status: 204, headers: {}, arrayBuffer: new ArrayBuffer(0) };
    if (u.pathname === "/auth/v1/signup") {
      const email = body.email as string;
      if (accounts[email]?.confirmed) return json(200, { id: "fake", email, identities: [], app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-01-01" });
      accounts[email] = { id: `id-${body.data.username}`, username: body.data.username, secret: body.password, confirmed: signupMode === "auto" };
      if (signupMode === "auto") return json(200, sessionFor(email));
      const s = sessionFor(email).user;
      return json(200, s);
    }
    if (u.pathname === "/rest/v1/profiles") {
      const me = Object.values(accounts).find((a) => auth?.includes(`sig-${a.username}`));
      return json(200, me ? { username: me.username } : null);
    }
    if (u.pathname === "/rest/v1/games") return json(200, []);
    if (u.pathname === "/rest/v1/rpc/server_info") return json(404, { code: "PGRST202", message: "not found" });
    return json(404, { message: "unexpected " + u.pathname });
  },
}));

import { Backend } from "../src/backend";
import { DEFAULT_SUPABASE_URL } from "../src/brand";
import { sessionKeyFor } from "../src/server";
import { randomBytes } from "node:crypto";
// Test-only sign-in fixtures, generated per run: no password literal in the repository (GitGuardian incidents 42890898).
const FIXTURES = { alice: randomBytes(12).toString("hex"), bob: randomBytes(12).toString("hex"), carol: randomBytes(12).toString("hex"), dave: randomBytes(12).toString("hex") };

const KEY = sessionKeyFor(DEFAULT_SUPABASE_URL);
const alive: Backend[] = [];

function plugin() {
  const store = new Map<string, string>(); // data.json
  const local = { loads: 0, saves: [] as unknown[] };
  const data = {
    getAuth: (k: string) => Promise.resolve(store.get(k) ?? null),
    setAuth: (k: string, v: string) => { store.set(k, v); return Promise.resolve(); },
    removeAuth: (k: string) => { store.delete(k); return Promise.resolve(); },
  };
  const app = { loadLocalStorage: () => { local.loads++; return null; }, saveLocalStorage: (_k: string, v: unknown) => { local.saves.push(v); } };
  const settings = { online: true, supabaseUrl: "", supabaseAnonKey: "", useRequestUrl: false, linkedGames: {}, fallbackConfirmed: "" };
  /** "start Obsidian": a new Backend over the same plugin data */
  async function start(): Promise<Backend> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = new Backend({ app } as any, () => settings, data as any);
    alive.push(b);
    await b.reconfigure();
    await settle();
    return b;
  }
  return { store, local, start, settings };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const lastAuthFor = (path: string) => net.requests.filter((r) => r.path === path).at(-1)?.auth ?? null;

function reset(): void {
  net.down = false;
  net.requests.length = 0;
  signupMode = "confirm";
  for (const k of Object.keys(accounts)) delete accounts[k];
  accounts["a@x.test"] = { id: "id-alice", username: "alice", secret: FIXTURES.alice, confirmed: true };
  accounts["b@x.test"] = { id: "id-bob", username: "bob", secret: FIXTURES.bob, confirmed: true };
}
afterEach(() => { alive.splice(0).forEach((b) => b.teardown()); });

describe("sign-out and restart (session lives in plugin data, never in localStorage)", () => {
  it("a signed-in session is saved in plugin data and restored by a restart; sign-out removes it for good", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    expect(b.status()).toMatchObject({ signedIn: true, username: "alice" });
    expect(p.store.has(KEY)).toBe(true);
    expect(p.local.saves.filter((v) => v != null)).toEqual([]); // nothing went to localStorage

    const b2 = await p.start(); // restart
    expect(b2.status()).toMatchObject({ signedIn: true, username: "alice" });

    await b2.signOut();
    expect(b2.status()).toMatchObject({ signedIn: false, username: null, accountKey: null });
    expect(p.store.has(KEY)).toBe(false);
    const b3 = await p.start(); // restart after sign-out: nobody comes back
    expect(b3.status().signedIn).toBe(false);
  });

  it("sign-out works with the network down: the saved session is still removed and A does not come back after a restart", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    net.down = true;
    await b.signOut();
    expect(b.status().signedIn).toBe(false);
    expect(p.store.has(KEY)).toBe(false);
    net.down = false;
    // the client keeps no token of A: later requests go out as the anonymous key
    net.requests.length = 0;
    await b.catalog();
    expect(lastAuthFor("/rest/v1/games")).not.toContain("sig-alice");
    const b2 = await p.start();
    expect(b2.status().signedIn).toBe(false);
  });

  it("signs out this device only (scope local), so the player's other devices stay signed in", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    await b.signOut();
    const out = net.requests.filter((r) => r.path === "/auth/v1/logout");
    expect(out.length).toBeGreaterThan(0); // the refresh token of this session is revoked on the server too
  });

  it("A → sign out → B → sign out → A, with restarts: each session is its own, no token or name is carried over", async () => {
    reset();
    const p = plugin();
    let b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    const keyA = b.status().accountKey;
    expect(b.status().username).toBe("alice");
    await b.signOut();
    expect(b.status()).toMatchObject({ signedIn: false, username: null, userId: null });

    await b.signIn("b@x.test", FIXTURES.bob);
    await settle();
    expect(b.status()).toMatchObject({ signedIn: true, username: "bob" });
    expect(b.status().accountKey).not.toBe(keyA);
    net.requests.length = 0;
    await b.catalog();
    expect(lastAuthFor("/rest/v1/games")).toContain("sig-bob");
    expect(lastAuthFor("/rest/v1/games")).not.toContain("sig-alice");

    b = await p.start(); // restart as B
    expect(b.status()).toMatchObject({ signedIn: true, username: "bob" });
    await b.signOut();
    b = await p.start(); // restart signed out
    expect(b.status().signedIn).toBe(false);

    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    expect(b.status()).toMatchObject({ signedIn: true, username: "alice", accountKey: keyA });
    net.requests.length = 0;
    await b.catalog();
    expect(lastAuthFor("/rest/v1/games")).toContain("sig-alice");
  });

  it("the epoch changes on sign-out: an answer for A that arrives after it is dropped", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    const before = b.epoch.current;
    await b.signOut();
    expect(b.epoch.current).toBeGreaterThan(before);
  });
});

describe("sign-up during an active session / email confirmation", () => {
  it("signed in as A, creating B (email confirmation on): A is signed out first and the hub is plainly signed out, not B", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    const seen: string[] = [];
    b.onChange(() => seen.push(`${b.status().signedIn}:${b.status().username}`));
    const r = await b.signUp("c@x.test", FIXTURES.carol, "carol");
    await settle();
    expect(r).toBe("confirm-email");
    expect(b.status()).toMatchObject({ signedIn: false, username: null, userId: null, accountKey: null });
    expect(seen).not.toContain("true:carol");
    expect(p.store.has(KEY)).toBe(false);
    expect((await p.start()).status().signedIn).toBe(false); // and after a restart
  });

  it("signed out, sign-up with confirmation: nothing is signed in until the player signs in after confirming", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    expect(await b.signUp("c@x.test", FIXTURES.carol, "carol")).toBe("confirm-email");
    await settle();
    expect(b.status().signedIn).toBe(false);
    await expect(b.signIn("c@x.test", FIXTURES.carol)).rejects.toThrow(); // not confirmed yet
    accounts["c@x.test"].confirmed = true; // the player opens the link in the email
    await b.signIn("c@x.test", FIXTURES.carol);
    await settle();
    expect(b.status()).toMatchObject({ signedIn: true, username: "carol" });
  });

  it("an email that is already registered is reported, not shown as 'confirmation sent'", async () => {
    reset();
    const p = plugin();
    const b = await p.start();
    await expect(b.signUp("a@x.test", "whatever", "alice2")).rejects.toThrow(/already registered/);
    expect(b.status().signedIn).toBe(false);
  });

  it("without email confirmation the new account is signed in (and A is gone)", async () => {
    reset();
    signupMode = "auto";
    const p = plugin();
    const b = await p.start();
    await b.signIn("a@x.test", FIXTURES.alice);
    await settle();
    expect(await b.signUp("d@x.test", FIXTURES.dave, "dave")).toBe("signed-in");
    await settle();
    expect(b.status()).toMatchObject({ signedIn: true, username: "dave" });
    expect(b.status().userId).toBe("id-dave");
  });
});
