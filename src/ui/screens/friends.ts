// Friends: debounced nickname search, incoming requests, friends and sent requests (one cached request).
import type { FriendRow } from "../../backend";
import { t } from "../../i18n";
import { isStale } from "../../session-epoch";
import { button, emptyState, searchField, section } from "../components";
import type { HubCtx } from "../context";
import { friendMsg } from "../text";
import { userRow } from "./people";

export async function renderFriends(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const searchBox = el.createDiv({ cls: "og-card og-friend-search" });
  const results = searchBox.createDiv({ cls: "og-search-results", attr: { "aria-live": "polite" } });
  let seq = 0;
  const input = searchField(searchBox, {
    value: "", placeholder: t("friends.search"), label: t("friends.search"), delayMs: 300,
    onInput: (raw) => void (async () => {
      const my = ++seq;
      results.empty();
      const q = raw.trim();
      if (q.length < 2) return;
      try {
        const users = await ctx.backend.searchUsers(q);
        if (my !== seq || !ctx.alive()) return;
        if (!users.length) results.createDiv({ cls: "og-muted", text: t("friends.nobody") });
        for (const u of users) {
          const r = userRow(results, ctx, u.username, u.avatar_url, u.display_name);
          if (u.id !== ctx.status().userId) {
            button(r, {
              text: t("friends.add"), icon: "user-plus", cls: "og-btn-sm",
              onClick: async () => {
                const res = await ctx.backend.sendFriendRequest(u.username).catch((e) => (e as Error).message);
                ctx.notify(friendMsg(res));
                ctx.data.invalidate("friends");
                void ctx.refreshNotices();
              },
            });
          }
        }
      } catch (e) { if (!isStale(e)) results.createDiv({ cls: "og-error", text: (e as Error).message }); }
    })(),
  });
  searchBox.insertBefore(input.parentElement!, results);

  const list = await ctx.data.friends();
  if (!ctx.alive()) return;
  const act = (fn: () => Promise<unknown>) => async () => {
    try { await fn(); } catch (e) { if (!isStale(e)) ctx.notify((e as Error).message); }
    ctx.data.invalidate("friends"); ctx.data.invalidate("profile:");
    void ctx.refreshNotices();
    ctx.rerender();
  };
  const group = (title: string, rows: FriendRow[], actions: (row: HTMLElement, f: FriendRow) => void) => {
    if (!rows.length) return;
    const s = section(el, `${title} (${rows.length})`);
    const box = s.createDiv({ cls: "og-card og-people", attr: { role: "list" } });
    for (const f of rows) {
      const row = userRow(box, ctx, f.username, f.avatar_url, f.display_name, f.last_seen_at);
      row.setAttribute("role", "listitem");
      actions(row.createDiv({ cls: "og-user-actions" }), f);
    }
  };
  group(t("friends.requests"), list.filter((f) => f.direction === "incoming"), (a, f) => {
    button(a, { text: t("friends.accept"), cta: true, cls: "og-btn-sm", onClick: act(() => ctx.backend.respondFriend(f.user_id, true)) });
    button(a, { text: t("friends.decline"), cls: "og-btn-sm", onClick: act(() => ctx.backend.respondFriend(f.user_id, false)) });
  });
  group(t("friends.friends"), list.filter((f) => f.direction === "mutual"), (a, f) => {
    button(a, { text: t("friends.remove"), cls: "og-btn-sm", onClick: act(() => ctx.backend.removeFriend(f.user_id)) });
  });
  group(t("friends.sent"), list.filter((f) => f.direction === "outgoing"), (a, f) => {
    button(a, { text: t("friends.cancel"), cls: "og-btn-sm", onClick: act(() => ctx.backend.removeFriend(f.user_id)) });
  });
  if (!list.length) emptyState(el, { icon: "users", title: t("friends.emptyTitle"), body: t("friends.emptyBody") });
}
