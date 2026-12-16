// Player rows shared by friends, reviews and profiles.
import { t } from "../../i18n";
import { fromNow } from "../../views/time";
import { picture } from "../components";
import type { HubCtx } from "../context";

export function userRow(parent: HTMLElement, ctx: HubCtx, username: string, avatar: string | null, displayName: string | null, lastSeen?: string | null): HTMLElement {
  const row = parent.createDiv({ cls: "og-user" });
  picture(row, avatar, username, "og-avatar-sm", ctx.image);
  const name = row.createEl("button", { cls: "og-user-name", attr: { type: "button", "aria-label": t("people.open", { name: username }) } });
  name.createSpan({ text: "@" + username });
  if (displayName) name.createSpan({ cls: "og-muted", text: " " + displayName });
  if (lastSeen) name.createDiv({ cls: "og-muted", text: t("people.seen", { when: fromNow(lastSeen) }) });
  name.addEventListener("click", () => ctx.go({ section: "profile", profileName: username }));
  return row;
}
