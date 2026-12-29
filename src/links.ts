// Which games the player allowed to sync, per server + account. Pure, unit-tested.
import type { LinkedGame } from "./settings";

/** 1.2.0 key: "<accountKey>::<gameId>". 1.1 used just "<gameId>" with the user id inside the record. */
export function linkKey(accountKey: string, gameId: string): string {
  return `${accountKey}::${gameId}`;
}

export function parseLinkKey(key: string): { accountKey: string | null; gameId: string } {
  const i = key.lastIndexOf("::");
  return i < 0 ? { accountKey: null, gameId: key } : { accountKey: key.slice(0, i), gameId: key.slice(i + 2) };
}

/**
 * Is the game allowed for this account? A 1.1 record (keyed by game id) counts when its user id matches;
 * it is moved to the new key on the spot. User ids are random UUIDs, so they never match across servers.
 * Returns true when `links` was changed and should be saved.
 */
export function findLink(links: Record<string, LinkedGame>, accountKey: string, userId: string, gameId: string): { linked: boolean; migrated: boolean } {
  const k = linkKey(accountKey, gameId);
  if (links[k]) return { linked: true, migrated: false };
  const legacy = links[gameId];
  if (legacy && legacy.userId === userId) {
    links[k] = { ...legacy, accountKey, gameId };
    delete links[gameId];
    return { linked: true, migrated: true };
  }
  return { linked: false, migrated: false };
}

export function addLink(links: Record<string, LinkedGame>, accountKey: string, userId: string, gameId: string, name: string, now: number): void {
  links[linkKey(accountKey, gameId)] = { userId, name, linkedAt: now, accountKey, gameId };
  const legacy = links[gameId];
  if (legacy && legacy.userId === userId) delete links[gameId];
}

/** Removes the link of this game for this account (and its 1.1 record). */
export function removeLink(links: Record<string, LinkedGame>, accountKey: string | null, userId: string | null, gameId: string): void {
  if (accountKey) delete links[linkKey(accountKey, gameId)];
  const legacy = links[gameId];
  if (legacy && (userId == null || legacy.userId === userId)) delete links[gameId];
}
