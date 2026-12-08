// Which image URLs the hub may load. Pure, unit-tested.
// Every <img> request leaks the viewer's IP and timing to the image host, so the hub only loads images from
// the ObsiGama server's own public storage (WebP files in known buckets) or images bundled inside the plugin.

export const IMAGE_BUCKETS = ["avatars", "game-icons", "badge-icons"] as const;

const STORAGE_PATH = new RegExp(`^/storage/v1/object/public/(${IMAGE_BUCKETS.join("|")})/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*\\.webp$`);

/**
 * The URL to load, or null to show a placeholder instead.
 * @param serverUrl the Supabase URL in use (images from any other host are refused)
 */
export function trustedImageUrl(url: string | null | undefined, serverUrl: string): string | null {
  if (!url) return null;
  if (url.startsWith("data:")) return /^data:image\/(webp|png);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : null;
  let u: URL, srv: URL;
  try { u = new URL(url); srv = new URL(serverUrl); } catch { return null; }
  if (u.origin !== srv.origin || u.username || u.password || u.hash) return null;
  if (u.search && !/^\?v=\d{1,16}$/.test(u.search)) return null;
  if (u.pathname.includes("..") || !STORAGE_PATH.test(u.pathname)) return null;
  return u.href;
}
