// Profiles (mine and other players'): header, friend buttons, counters, badges, games, achievements, friends,
// activity, and for my own profile the edit form (nickname, display name, bio, avatar, privacy, review visibility).
// One get_profile request (cached 60 s); privacy is enforced by the server (restricted profiles show only the head).
import type { Profile, ProfileGame, ReviewItem } from "../../backend";
import { renderStats, statEntries } from "../stat-view";
import { PLATFORM_NAME } from "../../brand";
import { t, tn } from "../../i18n";
import { isStale } from "../../session-epoch";
import { fmtDate, fromNow } from "../../views/time";
import { setIcon } from "obsidian";
import { button, emptyState, fmtDuration, fmtNumber, gameArt, picture, progressBar, section, statTile } from "../components";
import type { HubCtx } from "../context";
import { activityText, friendMsg } from "../text";
import { feedCard } from "../feed-card";
import { reviewToItem } from "../feed-model";

export async function renderProfile(el: HTMLElement, ctx: HubCtx): Promise<void> {
  const name = ctx.route().profileName ?? ctx.status().username;
  if (!name) { el.createDiv({ cls: "og-muted", text: t("profile.loading") }); return; }
  const p = await ctx.data.profile(name);
  if (!ctx.alive()) return;
  if (!p) { emptyState(el, { icon: "user-x", title: t("profile.notFound", { name }) }); return; }

  const head = el.createDiv({ cls: "og-profile-head" });
  picture(head, p.avatar_url, p.username, "og-avatar-lg", ctx.image);
  const info = head.createDiv({ cls: "og-profile-info" });
  info.createEl("h1", { cls: "og-profile-name", text: p.display_name || "@" + p.username });
  if (p.display_name) info.createDiv({ cls: "og-muted", text: "@" + p.username });
  info.createDiv({ cls: "og-muted", text: t("profile.since", { brand: PLATFORM_NAME, date: fmtDate(p.created_at) }) });
  relationButtons(info, ctx, p);

  if (p.restricted) {
    emptyState(el, { icon: "lock", title: t("profile.restricted") });
    // a friends-only player may still share reviews (reviews_public): the server decides, an empty list shows nothing
    await renderUserReviews(el, ctx, p, true);
    return;
  }
  if (p.bio) el.createEl("p", { cls: "og-prose og-bio", text: p.bio });

  await renderLevel(el, ctx, p);
  if (!ctx.alive()) return;

  if (p.counts) {
    const stats = el.createDiv({ cls: "og-stats" });
    statTile(stats, fmtNumber(p.counts.games), t("profile.games"), "library");
    statTile(stats, fmtNumber(p.counts.runs), t("profile.runs"), "repeat");
    if (p.games?.length) statTile(stats, fmtDuration(p.games.reduce((a, g) => a + (g.playtime_ms || 0), 0)), t("home.statPlaytime"), "clock");
    statTile(stats, fmtNumber(p.counts.achievements), t("profile.achievements"), "trophy");
    if (p.badges) statTile(stats, fmtNumber(p.badges.length), t("profile.badges"), "award");
    statTile(stats, fmtNumber(p.counts.friends), t("profile.friends"), "users");
  }

  if (p.badges?.length) {
    const s = section(el, t("profile.badges"));
    const row = s.createDiv({ cls: "og-badges" });
    for (const b of p.badges) {
      const chip = row.createDiv({ cls: "og-badge", attr: { title: `${b.description ?? ""}\n${fmtDate(b.awarded_at)}` } });
      const icon = ctx.image(b.icon_url);
      if (icon) chip.createEl("img", { cls: "og-badge-img", attr: { src: icon, alt: "", loading: "lazy" } });
      else setIcon(chip.createSpan({ cls: "og-badge-icon", attr: { "aria-hidden": "true" } }), "award");
      chip.createSpan({ text: b.name });
    }
  }

  renderShowcase(el, ctx, p);

  if (p.games?.length) {
    const names = await ctx.data.statNames(p.games.filter((g) => g.stats || g.best).map((g) => g.game_id));
    if (!ctx.alive()) return;
    const s = section(el, t("profile.games"));
    const list = s.createDiv({ cls: "og-pgames", attr: { role: "list" } });
    for (const g of p.games) gameCard(list, ctx, g, names.get(g.game_id));
  }

  if (p.recent_achievements?.length) {
    const s = section(el, t("profile.recentAchievements"));
    const item = (list: HTMLElement, a: (typeof p.recent_achievements)[number]) => {
      const r = list.createDiv({ cls: "og-feed-item", attr: { role: "listitem" } });
      r.createSpan({ cls: "og-feed-icon", text: a.icon ?? "🏆", attr: { "aria-hidden": "true" } });
      r.createSpan({ cls: "og-feed-text", text: a.name });
      r.createSpan({ cls: "og-muted og-feed-when", text: fromNow(a.unlocked_at) });
    };
    const first = s.createDiv({ cls: "og-feed", attr: { role: "list" } });
    for (const a of p.recent_achievements.slice(0, ACH_SHOWN)) item(first, a);
    if (p.recent_achievements.length > ACH_SHOWN) {
      const more = s.createEl("details", { cls: "og-more-list" });
      more.createEl("summary", { text: t("profile.allAchievements", { n: p.recent_achievements.length }) });
      const rest = more.createDiv({ cls: "og-feed", attr: { role: "list" } });
      for (const a of p.recent_achievements.slice(ACH_SHOWN)) item(rest, a);
    }
  }

  await renderUserReviews(el, ctx, p, false);
  if (!ctx.alive()) return;

  if (p.activity?.length) {
    const s = section(el, t("profile.activity"));
    const list = s.createDiv({ cls: "og-feed", attr: { role: "list" } });
    for (const a of p.activity) {
      const r = list.createDiv({ cls: "og-feed-item", attr: { role: "listitem" } });
      r.createSpan({ cls: "og-feed-text", text: activityText(a) });
      r.createSpan({ cls: "og-muted og-feed-when", text: fromNow(a.created_at) });
    }
  }

  if (p.friends?.length) {
    const s = section(el, t("profile.friends"));
    const row = s.createDiv({ cls: "og-friend-chips" });
    for (const f of p.friends) {
      const chip = row.createEl("button", { cls: "og-friend-chip", attr: { type: "button", "aria-label": t("people.open", { name: f.username }) } });
      picture(chip, f.avatar_url, f.username, "og-avatar-xs", ctx.image);
      chip.createSpan({ text: f.username });
      chip.addEventListener("click", () => ctx.go({ section: "profile", profileName: f.username }));
    }
  }

  if (!p.games?.length && !p.recent_achievements?.length && !p.activity?.length && !p.badges?.length) {
    emptyState(el, { icon: "gamepad-2", title: p.relation === "self" ? t("profile.emptySelf") : t("profile.empty") });
  }
  if (p.relation === "self") renderEdit(el, ctx, p, head);
}

const ACH_SHOWN = 6;

const reviewsUi = new Map<string, { stamp: number; rows: ReviewItem[]; more: boolean }>();
const REVIEWS_PAGE = 10;

/** "Reviews" on a profile: the author's reviews the viewer may see (RLS can_view_reviews), newest first. */
async function renderUserReviews(el: HTMLElement, ctx: HubCtx, p: Profile, quietIfEmpty: boolean): Promise<void> {
  if (!ctx.data.feedAvailable()) return;
  let st = reviewsUi.get(p.id);
  if (!st || st.stamp !== ctx.data.stamp) {
    let rows: ReviewItem[] = [];
    try { rows = await ctx.data.userReviews(p.id, null, REVIEWS_PAGE); } catch (e) { if (isStale(e)) throw e; return; }
    if (!ctx.alive()) return;
    st = { stamp: ctx.data.stamp, rows, more: rows.length >= REVIEWS_PAGE };
    reviewsUi.set(p.id, st);
  }
  if (!st.rows.length && quietIfEmpty) return;
  const s = section(el, t("profile.reviews"));
  s.addClass("og-profile-reviews");
  if (!st.rows.length) { s.createDiv({ cls: "og-muted og-pad", text: p.relation === "self" ? t("profile.noReviewsSelf") : t("profile.noReviews") }); return; }
  const cat = await ctx.data.catalogOrOffline();
  if (!ctx.alive()) return;
  const games = new Map(cat.games.map((g) => [g.id, g]));
  const list = s.createDiv({ cls: "og-feed-list" });
  for (const r of st.rows) feedCard(list, ctx, reviewToItem(r), games.get(r.game_id));
  if (st.more) {
    const cur = st;
    const more = button(s, {
      text: t("feed.loadMore"), cls: "og-more",
      onClick: async () => {
        more.disabled = true;
        const last = cur.rows[cur.rows.length - 1];
        try {
          const rows = await ctx.data.userReviews(p.id, { at: last.updated_at, user: last.user_id, game: last.game_id }, REVIEWS_PAGE);
          const seen = new Set(cur.rows.map((r) => r.game_id));
          cur.rows.push(...rows.filter((r) => !seen.has(r.game_id)));
          cur.more = rows.length >= REVIEWS_PAGE;
          ctx.rerender();
        } catch (e) { more.disabled = false; if (!isStale(e)) ctx.notify((e as Error).message); }
      },
    });
  }
}

/** Level card: real levels only when the server lists the "levels" feature (draft migration v8); otherwise a notice. */
async function renderLevel(el: HTMLElement, ctx: HubCtx, p: Profile): Promise<void> {
  if (!ctx.data.levelsAvailable()) {
    const card = el.createDiv({ cls: "og-card og-level og-level-pending" });
    setIcon(card.createSpan({ cls: "og-level-icon", attr: { "aria-hidden": "true" } }), "sparkles");
    const txt = card.createDiv();
    txt.createDiv({ cls: "og-label", text: t("level.title") });
    txt.createDiv({ cls: "og-muted", text: t("level.pending") });
    return;
  }
  const map = await ctx.data.levels([p.id]);
  const lv = map?.get(p.id);
  if (!lv || !ctx.alive()) return;
  const card = el.createDiv({ cls: "og-card og-level" });
  card.createDiv({ cls: "og-level-badge", text: String(lv.level), attr: { "aria-hidden": "true" } });
  const txt = card.createDiv({ cls: "og-level-text" });
  txt.createDiv({ cls: "og-label", text: t("level.n", { n: lv.level }) });
  txt.createDiv({ cls: "og-muted", text: lv.max ? t("level.max", { xp: fmtNumber(lv.xp) }) : t("level.xp", { into: fmtNumber(lv.into), need: fmtNumber(lv.need), xp: fmtNumber(lv.xp) }) });
  if (!lv.max) progressBar(txt, lv.into, lv.need);
}

/** One game on a profile: icon + name, runs and play time, achievement progress, key stats, the rest under "More". */
function gameCard(list: HTMLElement, ctx: HubCtx, g: ProfileGame, names: Map<string, string> | undefined): void {
  const card = list.createDiv({ cls: "og-card og-pgame", attr: { role: "listitem" } });
  const head = card.createDiv({ cls: "og-pgame-head" });
  gameArt(head, { id: g.game_id, name: g.name, icon_url: g.icon_url }, "og-pgame-art", ctx.image);
  const info = head.createDiv({ cls: "og-pgame-info" });
  info.createEl("h3", { cls: "og-pgame-name", text: g.name, attr: { title: g.name } });
  const meta = [tn("lib.runs", g.runs), fmtDuration(g.playtime_ms), g.last_played_at ? t("profile.lastPlayed", { when: fromNow(g.last_played_at) }) : t("profile.notPlayed")];
  info.createDiv({ cls: "og-muted og-pgame-meta", text: meta.join(" · ") });
  button(head, {
    text: t("profile.openGame"), cls: "og-btn-sm og-pgame-open", icon: "arrow-right",
    onClick: () => ctx.go({ section: "game", gameId: g.game_id, gameTab: "about" }),
  }).setAttribute("aria-label", `${t("profile.openGame")}: ${g.name}`);
  if (g.achievements_total) {
    const ach = card.createDiv({ cls: "og-pgame-ach" });
    ach.createDiv({ cls: "og-muted", text: t("ach.count", { n: g.achievements, total: g.achievements_total }) });
    progressBar(ach, g.achievements, g.achievements_total);
  }
  renderStats(card, statEntries(g.best, g.stats, names, { runs: g.runs, playtime_ms: g.playtime_ms }));
}

/** Up to three most-played games and the newest achievements, from the same get_profile answer. */
function renderShowcase(el: HTMLElement, ctx: HubCtx, p: Profile): void {
  const top = [...(p.games ?? [])].filter((g) => g.playtime_ms > 0 || g.runs > 0)
    .sort((a, b) => b.playtime_ms - a.playtime_ms || b.runs - a.runs).slice(0, 3);
  if (!top.length) return;
  const s = section(el, t("profile.showcase"));
  const row = s.createDiv({ cls: "og-showcase" });
  for (const g of top) {
    const card = row.createEl("button", { cls: "og-card og-showcase-item", attr: { type: "button", "aria-label": t("game.open", { name: g.name }) } });
    gameArt(card, { id: g.game_id, name: g.name, icon_url: g.icon_url }, "og-showcase-art", ctx.image);
    card.createDiv({ cls: "og-showcase-name", text: g.name });
    card.createDiv({ cls: "og-muted", text: fmtDuration(g.playtime_ms) + (g.achievements_total ? " · " + t("ach.count", { n: g.achievements, total: g.achievements_total }) : "") });
    card.addEventListener("click", () => ctx.go({ section: "game", gameId: g.game_id, gameTab: "about" }));
  }
}

function relationButtons(parent: HTMLElement, ctx: HubCtx, p: Profile): void {
  if (p.relation === "self" || !ctx.status().signedIn) return;
  const row = parent.createDiv({ cls: "og-row-inline" });
  const act = (fn: () => Promise<unknown>) => async () => {
    try { const r = await fn(); if (typeof r === "string") ctx.notify(friendMsg(r)); } catch (e) { if (!isStale(e)) ctx.notify((e as Error).message); }
    ctx.data.invalidate("profile:" + p.username.toLowerCase()); ctx.data.invalidate("friends");
    void ctx.refreshNotices();
    ctx.rerender();
  };
  if (p.relation === "none") button(row, { text: t("friends.add"), icon: "user-plus", cta: true, onClick: act(() => ctx.backend.sendFriendRequest(p.username)) });
  if (p.relation === "request_sent") button(row, { text: t("friends.cancelRequest"), onClick: act(() => ctx.backend.removeFriend(p.id)) });
  if (p.relation === "request_received") {
    button(row, { text: t("friends.accept"), cta: true, onClick: act(() => ctx.backend.respondFriend(p.id, true)) });
    button(row, { text: t("friends.decline"), onClick: act(() => ctx.backend.respondFriend(p.id, false)) });
  }
  if (p.relation === "friend") {
    row.createSpan({ cls: "og-pill og-pill-owned", text: t("friends.friend") });
    button(row, { text: t("friends.removeFriend"), onClick: act(() => ctx.backend.removeFriend(p.id)) });
  }
}

function renderEdit(el: HTMLElement, ctx: HubCtx, p: Profile, head: HTMLElement): void {
  const s = section(el, t("profile.edit"));
  const box = s.createDiv({ cls: "og-card og-form" });
  const avatarRow = box.createDiv({ cls: "og-row-inline" });
  const fileLabel = avatarRow.createEl("label", { cls: "og-btn", text: t("profile.avatarPick") });
  const file = fileLabel.createEl("input", { type: "file", cls: "og-visually-hidden", attr: { accept: "image/*" } });
  const avatarMsg = avatarRow.createSpan({ cls: "og-muted", text: t("profile.avatarHint"), attr: { "aria-live": "polite" } });
  file.addEventListener("change", () => void (async () => {
    const f = file.files?.[0];
    if (!f) return;
    avatarMsg.setText(t("profile.avatarUploading"));
    try {
      const url = await ctx.backend.uploadAvatar(f);
      ctx.data.invalidate("profile:");
      avatarMsg.setText(t("profile.avatarDone"));
      const safe = ctx.image(url);
      if (safe) {
        const old = head.querySelector(".og-avatar-lg");
        const img = createEl("img", { cls: "og-avatar-lg", attr: { src: safe, alt: "" } });
        if (old) old.replaceWith(img); else head.prepend(img);
      }
    } catch (e) { avatarMsg.setText((e as Error).message); }
  })());
  const field = (label: string) => box.createEl("label", { cls: "og-field" }).createSpan({ cls: "og-label", text: label }).parentElement!;
  const user = field(t("profile.nickname")).createEl("input", { type: "text", cls: "og-input", value: p.username, attr: { maxlength: "20" } });
  const dn = field(t("profile.displayName")).createEl("input", { type: "text", cls: "og-input", value: p.display_name ?? "", attr: { maxlength: "40" } });
  const bio = field(t("profile.about")).createEl("textarea", { cls: "og-input", attr: { maxlength: "300", rows: "3" } });
  bio.value = p.bio ?? "";
  const counter = box.createDiv({ cls: "og-muted", text: `${bio.value.length}/300` });
  bio.addEventListener("input", () => counter.setText(`${bio.value.length}/300`));
  const privacy = field(t("profile.privacy")).createEl("select", { cls: "dropdown" });
  for (const [v, label] of [["public", t("profile.privacyPublic")], ["friends", t("profile.privacyFriends")]]) privacy.createEl("option", { value: v, text: label });
  privacy.value = p.privacy;
  // reviews of a "friends only" profile are hidden from everyone else unless this is on (enforced by the server)
  const revRow = box.createEl("label", { cls: "og-check" });
  const revPublic = revRow.createEl("input", { type: "checkbox" });
  revRow.createSpan({ text: t("profile.reviewsPublic") });
  let revKnown: boolean | null = null;
  const showRev = () => revRow.toggleClass("og-hidden", !(revKnown !== null && privacy.value === "friends"));
  showRev();
  privacy.addEventListener("change", showRev);
  void ctx.data.reviewsPublic().then((v) => {
    if (!ctx.alive()) return;
    revKnown = v;
    revPublic.checked = v === true;
    showRev();
  }).catch(() => undefined);
  const msg = box.createDiv({ cls: "og-muted", attr: { "aria-live": "polite" } });
  const saveRow = box.createDiv({ cls: "og-row-inline" });
  button(saveRow, {
    text: t("action.save"), cta: true,
    onClick: async () => {
      const u = user.value.trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) { msg.setText(t("auth.nickRule")); return; }
      try {
        await ctx.backend.updateProfile({
          username: u === p.username ? undefined : u,
          display_name: dn.value.trim() || null,
          bio: bio.value.trim().slice(0, 300) || null,
          privacy: privacy.value === "friends" ? "friends" : "public",
          ...(revKnown === null ? {} : { reviews_public: revPublic.checked }),
        });
        if (revKnown !== null) revKnown = revPublic.checked;
        ctx.data.reviewsChanged();
        ctx.data.invalidate("profile:");
        ctx.data.invalidate("reviews-public");
        ctx.data.invalidate("levels:");
        msg.setText(t("action.saved"));
        if (u !== p.username) ctx.rerender();
      } catch (e) { msg.setText((e as Error).message); }
    },
  });
}
