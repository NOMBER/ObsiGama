// Leaderboard view (Stage IV groundwork on today's server): board ("mode") picker, period, Everyone / Friends.
// Only what the existing get_leaderboard can answer is offered: all-time boards. Weekly / monthly boards need a server
// update and are listed as such, never simulated. "Friends" filters the same top 100 the server returned (privacy
// already applied by can_view), and says so.
import type { LeaderboardDef, LeaderboardRow } from "../backend";
import { t } from "../i18n";
import { fmtNumber, picture, segmented, select, type ImageGate } from "./components";

export type LbScope = "everyone" | "friends";
export type LbPeriod = "all";

export interface LeaderboardState { board: string | null; scope: LbScope; period: LbPeriod }

/** remembered per game while the hub is open (UI state, not saved) */
export const leaderboardUi = new Map<string, LeaderboardState>();

export function boardLabel(b: LeaderboardDef): string {
  return b.name || b.lb_id.replace(/[_-]+/g, " ");
}

/** Rows for the chosen scope: friends + me out of the server's list; ranks stay the global ones. */
export function scopeRows(rows: LeaderboardRow[], scope: LbScope, myId: string | null, friendIds: Set<string>): LeaderboardRow[] {
  if (scope === "everyone") return rows;
  return rows.filter((r) => r.user_id === myId || friendIds.has(r.user_id));
}

export interface LeaderboardOpts {
  boards: LeaderboardDef[];
  state: LeaderboardState;
  rows: LeaderboardRow[];
  myId: string | null;
  friendIds: Set<string>;
  signedIn: boolean;
  image: ImageGate;
  onChange: (s: LeaderboardState) => void;
  onOpenPlayer: (username: string) => void;
}

export function renderLeaderboard(parent: HTMLElement, o: LeaderboardOpts): void {
  const bar = parent.createDiv({ cls: "og-toolbar og-lb-bar" });
  if (o.boards.length > 1) {
    select(bar, t("lb.board"), o.boards.map((b) => ({ value: b.lb_id, label: boardLabel(b) })), o.state.board ?? o.boards[0].lb_id,
      (v) => o.onChange({ ...o.state, board: v }));
  }
  select<LbPeriod>(bar, t("lb.period"), [{ value: "all", label: t("lb.allTime") }], o.state.period, () => undefined);
  if (o.signedIn) {
    segmented<LbScope>(bar, t("lb.scope"), [
      { value: "everyone", label: t("lb.everyone") }, { value: "friends", label: t("lb.friends") },
    ], o.state.scope, (v) => o.onChange({ ...o.state, scope: v }));
  }
  parent.createDiv({ cls: "og-muted og-lb-note", text: t("lb.periodsLater") });

  const rows = scopeRows(o.rows, o.signedIn ? o.state.scope : "everyone", o.myId, o.friendIds);
  if (!rows.length) {
    parent.createDiv({ cls: "og-muted og-pad", text: o.state.scope === "friends" ? t("lb.noFriends") : t("lb.empty") });
    return;
  }
  if (o.state.scope === "friends") parent.createDiv({ cls: "og-muted og-lb-note", text: t("lb.friendsNote", { n: o.rows.length }) });
  const table = parent.createEl("table", { cls: "og-lb" });
  const head = table.createEl("thead").createEl("tr");
  for (const h of [t("lb.rank"), t("lb.player"), t("lb.score")]) head.createEl("th", { text: h, attr: { scope: "col" } });
  const body = table.createEl("tbody");
  for (const r of rows) {
    const tr = body.createEl("tr", { cls: r.user_id === o.myId ? "is-me" : "" });
    tr.createEl("td", { cls: "og-lb-rank", text: String(r.rank) });
    const who = tr.createEl("td").createEl("button", { cls: "og-lb-player", attr: { type: "button" } });
    picture(who, r.avatar_url, r.username, "og-avatar-xs", o.image);
    who.createSpan({ text: r.username + (r.user_id === o.myId ? " " + t("lb.you") : "") });
    who.addEventListener("click", () => o.onOpenPlayer(r.username));
    tr.createEl("td", { cls: "og-lb-score", text: fmtNumber(Number(r.value)) });
  }
}
