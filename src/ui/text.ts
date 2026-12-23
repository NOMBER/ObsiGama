// Texts built from server data (activity feed, friend request results), through the dictionaries.
import type { Profile } from "../backend";
import { PLATFORM_NAME } from "../brand";
import { t, type MessageKey } from "../i18n";

const FRIEND: Record<string, MessageKey> = {
  sent: "friend.sent", accepted: "friend.accepted", already_sent: "friend.alreadySent",
  already_friends: "friend.alreadyFriends", not_found: "friend.notFound", self: "friend.self", rate_limited: "friend.rateLimited",
};

export function friendMsg(r: string): string {
  const k = FRIEND[r];
  return k ? t(k) : r;
}

function fmtValue(v: unknown): string {
  return typeof v === "number" || typeof v === "string" ? String(v) : "";
}

export function activityText(a: NonNullable<Profile["activity"]>[number]): string {
  const name = typeof a.payload?.name === "string" ? a.payload.name : a.ref ?? "";
  const game = a.game_id ?? "";
  switch (a.kind) {
    case "joined": return t("act.joined", { brand: PLATFORM_NAME });
    case "first_play": return t("act.firstPlay", { game });
    case "achievement": return `🏆 ${name}${game ? ` (${game})` : ""}`;
    case "badge": return t("act.badge", { name });
    case "new_best": return t("act.newBest", { game, value: fmtValue(a.payload?.value) }) + (name ? ` (${name})` : "");
    case "friend": return t("act.friend", { name: a.friend ?? t("act.someone") });
    default: return a.kind;
  }
}
