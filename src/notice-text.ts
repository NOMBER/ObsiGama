import { t } from "./i18n";

export interface NoticeTextInput {
  kind: string;
  actor_username: string | null;
  badge_name: string | null;
}

export function noticeText(n: NoticeTextInput): string {
  const who = n.actor_username ? "@" + n.actor_username : t("notif.someone");
  switch (n.kind) {
    case "friend_request": return t("notif.friendRequest", { who });
    case "friend_accepted": return t("notif.friendAccepted", { who });
    case "badge": return t("notif.badge", { name: n.badge_name ?? t("notif.badgeDefault") });
    default: return n.kind;
  }
}
