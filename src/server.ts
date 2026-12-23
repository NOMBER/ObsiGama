// Which Supabase project to talk to. Pure (no Obsidian imports) so it is unit-tested.
import { DEFAULT_SUPABASE_KEY, DEFAULT_SUPABASE_URL, PLATFORM_NAME } from "./brand";

export interface ServerFields {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export interface ResolvedServer {
  url: string;
  key: string;
  /** true = the player's own server is used */
  custom: boolean;
  /**
   * Why the custom fields were ignored, in plain words (shown in settings and in the hub).
   * Set only when the player filled in something that cannot be used; the built-in server is used instead.
   */
  problem: string | null;
}

/**
 * The server actually used.
 * - both custom fields empty → the built-in server
 * - both filled in and valid → the custom server
 * - anything else (one field empty, not a URL, not https, a secret key, a too short key) → the built-in server,
 *   with `problem` saying what is wrong. Before 1.2.0 this left the hub with "Server is not configured".
 */
export function serverOf(s: ServerFields): ResolvedServer {
  const url = normalizeUrl(s.supabaseUrl), key = (s.supabaseAnonKey ?? "").trim();
  const builtIn = (problem: string | null): ResolvedServer => ({ url: DEFAULT_SUPABASE_URL, key: DEFAULT_SUPABASE_KEY, custom: false, problem });
  if (!url && !key) return builtIn(null);
  const problem = customServerProblem(url, key);
  if (problem) return builtIn(`${problem} Using the built-in ${PLATFORM_NAME} server until this is fixed.`);
  return { url, key, custom: true, problem: null };
}

/** What is wrong with a custom server, or null when it can be used. */
/**
 * Fingerprint of the custom server fields as typed (not a secret: a short hash). The player's "use the built-in
 * server for sync" confirmation is stored with it, so it no longer applies as soon as the fields change.
 */
export function fallbackFingerprint(s: ServerFields): string {
  let h = 0x811c9dc5;
  const str = `${normalizeUrl(s.supabaseUrl)}\n${(s.supabaseAnonKey ?? "").trim()}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Sync is paused while the custom server fields are invalid (so the built-in server is used for browsing) and the
 * player has not confirmed that game progress may go to the built-in server instead. Never silently to another project.
 */
export function syncPaused(s: ServerFields & { fallbackConfirmed?: string }): boolean {
  return !!serverOf(s).problem && s.fallbackConfirmed !== fallbackFingerprint(s);
}

export function customServerProblem(urlRaw: string, keyRaw: string): string | null {
  const url = normalizeUrl(urlRaw), key = (keyRaw ?? "").trim();
  if (!url) return "Custom server: the project URL is empty.";
  if (!key) return "Custom server: the publishable key is empty.";
  if (!isServerUrl(url)) return "Custom server: the project URL must look like https://<project>.supabase.co.";
  if (isSecretKey(key)) return "Custom server: that is a secret key. Never paste it into a plugin; use the publishable (anon) key.";
  if (!looksLikePublishableKey(key)) return "Custom server: the key does not look like a publishable (sb_publishable_…) or anon key.";
  return null;
}

/** https://host[:port] (no path, query or credentials). http is allowed only for a local development server. */
export function isServerUrl(u: string): boolean {
  let p: URL;
  try { p = new URL(u); } catch { return false; }
  if (p.username || p.password || p.search || p.hash) return false;
  if (p.pathname !== "/" && p.pathname !== "") return false;
  if (p.protocol === "https:") return p.hostname.length > 0;
  return p.protocol === "http:" && (p.hostname === "localhost" || p.hostname === "127.0.0.1");
}

/** Trims spaces and trailing slashes; the URL is compared and hashed in this form. */
export function normalizeUrl(u: string): string {
  return (u ?? "").trim().replace(/\/+$/, "");
}

export function looksLikePublishableKey(k: string): boolean {
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(k)) return true;
  // legacy anon JWT: three base64url parts
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(k) && k.length > 40;
}

/** A secret key bypasses Row Level Security and must never be used in a client. */
export function isSecretKey(k: string): boolean {
  if (k.startsWith("sb_secret_")) return true;
  if (!k.startsWith("eyJ")) return false;
  try {
    const part = k.split(".")[1] ?? "";
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return k.includes("service_role");
  }
}

/** Short stable id of a server (FNV-1a of the normalized URL). Used in storage keys and account keys. */
export function serverId(url: string): string {
  let h = 0x811c9dc5;
  const s = normalizeUrl(url).toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Server + account identity handed to games (PlatformStatus.accountKey). */
export function accountKey(url: string, userId: string): string {
  return `${serverId(url)}:${userId}`;
}

/** Where the session for a server is kept in plugin data. The built-in server keeps the 1.1 key so nobody is signed out. */
export function sessionKeyFor(url: string): string {
  return normalizeUrl(url) === normalizeUrl(DEFAULT_SUPABASE_URL) ? "obsigama-auth" : `obsigama-auth:${serverId(url)}`;
}

/** The server that issued a saved session: the `iss` of its access token without /auth/v1, or null. */
export function issuerUrl(rawSession: string): string | null {
  try {
    const s = JSON.parse(rawSession) as { access_token?: unknown };
    const part = (typeof s.access_token === "string" ? s.access_token : "").split(".")[1] ?? "";
    const p = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { iss?: unknown };
    if (typeof p.iss !== "string" || !/^https?:\/\//.test(p.iss)) return null;
    return normalizeUrl(p.iss.replace(/\/auth\/v1\/?$/, ""));
  } catch {
    return null;
  }
}

/** A saved session was issued by this server. */
export function sessionBelongsTo(rawSession: string, url: string): boolean {
  const iss = issuerUrl(rawSession);
  return iss != null && iss.toLowerCase() === normalizeUrl(url).toLowerCase();
}
