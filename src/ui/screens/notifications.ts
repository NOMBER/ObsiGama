// Notifications: the bell in the top bar (count + popover) and the full page. Both show the same summary
// (my_notifications_summary: unread count + 20 newest), polled only while the hub is visible and focused.
import type { NoticeRow } from "../../backend";
import { t } from "../../i18n";
import { noticeText } from "../../notice-text";
import { fromNow } from "../../views/time";
import { button, emptyState, iconButton } from "../components";
import type { HubCtx } from "../context";

export async function openNotice(ctx: HubCtx, n: NoticeRow): Promise<void> {
  try { if (!n.read_at) await ctx.backend.markNotificationsRead([n.id]); } catch { /* still navigate */ }
  if (n.kind === "badge") ctx.go({ section: "profile" });
  else if (n.actor_username) ctx.go({ section: "profile", profileName: n.actor_username });
  else void ctx.refreshNotices();
}

async function markAll(ctx: HubCtx): Promise<void> {
  try { await ctx.backend.markNotificationsRead(); await ctx.refreshNotices(); } catch (e) { ctx.notify((e as Error).message); }
}

function list(parent: HTMLElement, ctx: HubCtx, items: NoticeRow[], onOpen?: () => void): void {
  const ul = parent.createDiv({ cls: "og-notice-list", attr: { role: "list" } });
  for (const n of items) {
    const item = ul.createEl("button", { cls: "og-notice" + (n.read_at ? "" : " is-unread"), attr: { type: "button", role: "listitem" } });
    item.createSpan({ cls: "og-notice-dot", attr: { "aria-hidden": "true" } });
    const txt = item.createDiv({ cls: "og-notice-text" });
    txt.createDiv({ text: noticeText(n) });
    txt.createDiv({ cls: "og-muted", text: fromNow(n.created_at) + (n.read_at ? "" : " · " + t("notif.new")) });
    item.addEventListener("click", () => { onOpen?.(); void openNotice(ctx, n); });
  }
}

/** The bell button with its unread count; the popover opens below it. */
export function renderBell(parent: HTMLElement, ctx: HubCtx, state: { open: boolean }, redraw: () => void): HTMLElement {
  const wrap = parent.createDiv({ cls: "og-bell" });
  const unread = ctx.notices.unread;
  const btn = iconButton(wrap, "bell", unread ? t("notif.bellUnread", { n: unread }) : t("notif.title"), (ev) => {
    ev.stopPropagation();
    state.open = !state.open;
    redraw();
  });
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", String(state.open));
  if (unread > 0) wrap.createSpan({ cls: "og-bell-count", text: unread > 9 ? "9+" : String(unread), attr: { "aria-hidden": "true" } });
  if (state.open) {
    const pop = wrap.createDiv({ cls: "og-popover", attr: { role: "dialog", "aria-label": t("notif.title") } });
    pop.addEventListener("click", (ev) => ev.stopPropagation());
    pop.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { state.open = false; redraw(); btn.focus(); } });
    const head = pop.createDiv({ cls: "og-popover-head" });
    head.createSpan({ cls: "og-popover-title", text: t("notif.title") });
    if (unread > 0) button(head, { text: t("notif.markAll"), cls: "og-link-btn", onClick: () => void markAll(ctx) });
    if (!ctx.notices.items.length) pop.createDiv({ cls: "og-muted og-pad", text: t("notif.none") });
    else list(pop, ctx, ctx.notices.items.slice(0, 8), () => { state.open = false; });
    button(pop, { text: t("notif.all"), cls: "og-link-btn og-popover-foot", onClick: () => { state.open = false; ctx.go({ section: "notifications" }); } });
  }
  return wrap;
}

export async function renderNotifications(el: HTMLElement, ctx: HubCtx): Promise<void> {
  if (!ctx.notices.at) await ctx.refreshNotices();
  if (!ctx.alive()) return;
  const head = el.createDiv({ cls: "og-toolbar" });
  head.createDiv({ cls: "og-muted og-grow", text: ctx.notices.unread ? t("notif.unread", { n: ctx.notices.unread }) : t("notif.allRead") });
  if (ctx.notices.unread) button(head, { text: t("notif.markAll"), onClick: () => void markAll(ctx).then(() => ctx.rerender()) });
  if (!ctx.notices.items.length) { emptyState(el, { icon: "bell-off", title: t("notif.none"), body: t("notif.noneBody") }); return; }
  list(el.createDiv({ cls: "og-card" }), ctx, ctx.notices.items);
}
