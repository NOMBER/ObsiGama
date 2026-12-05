import { describe, expect, it } from "vitest";
import { DEFAULT_SUPABASE_KEY, DEFAULT_SUPABASE_URL } from "../src/brand";
import { accountKey, customServerProblem, fallbackFingerprint, isSecretKey, issuerUrl, serverId, serverOf, sessionBelongsTo, sessionKeyFor, syncPaused } from "../src/server";

const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const jwt = (payload: Record<string, unknown>) => "eyJhbGciOiJIUzI1NiJ9." + b64(payload) + ".signaturepart";
const GOOD_KEY = "sb_publishable_abcdefghijklmnop";

describe("server defaults", () => {
  it("works out of the box with the official server", () => {
    expect(serverOf({ supabaseUrl: "", supabaseAnonKey: "" })).toEqual({ url: DEFAULT_SUPABASE_URL, key: DEFAULT_SUPABASE_KEY, custom: false, problem: null });
    expect(DEFAULT_SUPABASE_URL).toMatch(/^https:\/\/[a-z0-9]+\.supabase\.co$/);
    expect(DEFAULT_SUPABASE_KEY.startsWith("sb_publishable_")).toBe(true);
    expect(isSecretKey(DEFAULT_SUPABASE_KEY)).toBe(false);
  });
  it("uses a valid custom server", () => {
    expect(serverOf({ supabaseUrl: " https://x.supabase.co/ ", supabaseAnonKey: ` ${GOOD_KEY} ` }))
      .toEqual({ url: "https://x.supabase.co", key: GOOD_KEY, custom: true, problem: null });
    expect(serverOf({ supabaseUrl: "https://x.supabase.co", supabaseAnonKey: jwt({ role: "anon", iss: "supabase" }) }).custom).toBe(true);
    expect(serverOf({ supabaseUrl: "http://localhost:54321", supabaseAnonKey: GOOD_KEY }).custom).toBe(true);
  });
  it("falls back to the built-in server with a clear reason when the custom fields are incomplete or invalid", () => {
    const cases: [string, string, RegExp][] = [
      ["https://x.supabase.co", "", /key is empty/],
      ["", GOOD_KEY, /URL is empty/],
      ["x.supabase.co", GOOD_KEY, /must look like https/],
      ["http://x.supabase.co", GOOD_KEY, /must look like https/],
      ["https://x.supabase.co/rest/v1", GOOD_KEY, /must look like https/],
      ["https://user:pw@x.supabase.co", GOOD_KEY, /must look like https/],
      ["not a url", "whatever", /must look like https/],
      ["https://x.supabase.co", "sb_secret_abcdefghijklmnop", /secret key/],
      ["https://x.supabase.co", jwt({ role: "service_role" }), /secret key/],
      ["https://x.supabase.co", "abc", /does not look like/],
    ];
    for (const [u, k, re] of cases) {
      const r = serverOf({ supabaseUrl: u, supabaseAnonKey: k });
      expect(r.custom, `${u} / ${k}`).toBe(false);
      expect(r.url).toBe(DEFAULT_SUPABASE_URL);
      expect(r.key).toBe(DEFAULT_SUPABASE_KEY);
      expect(r.problem, `${u} / ${k}`).toMatch(re);
      expect(r.problem).toMatch(/built-in ObsiGama server/);
      expect(customServerProblem(u, k)).toMatch(re);
    }
  });
  it("recognises secret keys", () => {
    expect(isSecretKey("sb_secret_abc")).toBe(true);
    expect(isSecretKey(jwt({ role: "service_role" }))).toBe(true);
    expect(isSecretKey(jwt({ role: "anon" }))).toBe(false);
  });
});

describe("per-server identity", () => {
  it("gives every server its own id, account key and session key", () => {
    expect(serverId("https://a.supabase.co")).toBe(serverId("https://A.supabase.co/"));
    expect(serverId("https://a.supabase.co")).not.toBe(serverId("https://b.supabase.co"));
    expect(accountKey("https://a.supabase.co", "u1")).not.toBe(accountKey("https://b.supabase.co", "u1"));
    expect(sessionKeyFor(DEFAULT_SUPABASE_URL)).toBe("obsigama-auth"); // 1.1 users stay signed in
    expect(sessionKeyFor("https://b.supabase.co")).toMatch(/^obsigama-auth:[0-9a-f]{8}$/);
  });
  it("checks which server a saved session came from", () => {
    const s = JSON.stringify({ access_token: jwt({ iss: "https://b.supabase.co/auth/v1", sub: "u" }) });
    expect(sessionBelongsTo(s, "https://b.supabase.co")).toBe(true);
    expect(sessionBelongsTo(s, "https://bb.supabase.co")).toBe(false);
    expect(sessionBelongsTo(s, DEFAULT_SUPABASE_URL)).toBe(false);
    expect(sessionBelongsTo("garbage", "https://b.supabase.co")).toBe(false);
    expect(issuerUrl(s)).toBe("https://b.supabase.co");
    // a 1.1 session of a custom server is moved to that server's key; the built-in one stays where it was
    expect(sessionKeyFor(issuerUrl(s)!)).toBe(sessionKeyFor("https://b.supabase.co"));
    const builtIn = JSON.stringify({ access_token: jwt({ iss: DEFAULT_SUPABASE_URL + "/auth/v1" }) });
    expect(sessionKeyFor(issuerUrl(builtIn)!)).toBe("obsigama-auth");
  });
});

describe("fallback to the built-in server needs explicit confirmation", () => {
  const bad = { supabaseUrl: "https://myproj.supabase.co", supabaseAnonKey: "sb_secret_abcdefghijklmnopqrstuvwxyz" };
  it("invalid custom fields pause sync until confirmed", () => {
    expect(syncPaused({ ...bad })).toBe(true);
    expect(syncPaused({ ...bad, fallbackConfirmed: "" })).toBe(true);
    expect(syncPaused({ ...bad, fallbackConfirmed: fallbackFingerprint(bad) })).toBe(false);
  });
  it("a confirmation stops applying as soon as the fields change", () => {
    const confirmed = fallbackFingerprint(bad);
    expect(syncPaused({ supabaseUrl: "https://other.supabase.co", supabaseAnonKey: bad.supabaseAnonKey, fallbackConfirmed: confirmed })).toBe(true);
    expect(syncPaused({ supabaseUrl: "notaurl", supabaseAnonKey: "", fallbackConfirmed: confirmed })).toBe(true);
  });
  it("no pause with the built-in server or a valid custom server", () => {
    expect(syncPaused({ supabaseUrl: "", supabaseAnonKey: "" })).toBe(false);
    expect(syncPaused({ supabaseUrl: "https://myproj.supabase.co", supabaseAnonKey: "sb_publishable_abcdefghijklmnopqrstuv" })).toBe(false);
  });
});
