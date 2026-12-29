// Stage IV-A feed model: order, keyset continuation, de-duplication across pages, the v7 merge, parsing of the
// draft v9 answers (malformed rows dropped, only https sources), latest version (never invented).
import { describe, expect, it } from "vitest";
import {
  compareFeed, kindsFor, mergePages, newGameItems, parseFeed, parseGameNews, latestVersion, reviewCursorAfter,
  reviewToItem, v7Page, isEdited, httpsOnly, type FeedItem, type FeedCursor,
} from "../src/ui/feed-model";
import type { ReviewItem } from "../src/backend";
import { game } from "./helpers/fake-hub";

const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const rev = (u: number, g: string, at: string, extra: Partial<ReviewItem> = {}): ReviewItem => ({
  user_id: U(u), game_id: g, recommend: true, body: `review ${u} ${g}`, created_at: at, updated_at: at,
  username: `user${u}`, display_name: null, avatar_url: null, ...extra,
});
const iso = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();

describe("feed order and filters", () => {
  it("kinds per filter: friends always means reviews only", () => {
    expect(kindsFor({ type: "all", friends: false, library: false })).toEqual(["new-game", "update", "patch-notes", "announcement", "review"]);
    expect(kindsFor({ type: "news", friends: false, library: true })).toEqual(["new-game", "update", "patch-notes", "announcement"]);
    expect(kindsFor({ type: "news", friends: true, library: false })).toEqual(["review"]);
    expect(kindsFor({ type: "reviews", friends: false, library: false })).toEqual(["review"]);
  });

  it("newest first, ties by key descending (same as SQL (at, key) desc in C collation)", () => {
    const a = { at: iso(5), key: "g:a" }, b = { at: iso(5), key: "r:x:y" }, c = { at: iso(9), key: "g:z" };
    expect([a, b, c].sort(compareFeed).map((i) => i.key)).toEqual(["g:z", "r:x:y", "g:a"]);
  });

  it("mergePages drops items already shown (no duplicates on Load more)", () => {
    const one = reviewToItem(rev(1, "g1", iso(3))), two = reviewToItem(rev(2, "g1", iso(2)));
    expect(mergePages([one], [one, two]).map((i) => i.key)).toEqual([one.key, two.key]);
  });

  it("edited = changed more than a minute after posting", () => {
    expect(isEdited({ at: iso(10), created_at: iso(10) })).toBe(false);
    expect(isEdited({ at: iso(12), created_at: iso(10) })).toBe(true);
    expect(isEdited({ at: iso(12), created_at: null })).toBe(false);
  });
});

describe("v7 feed (catalog dates + visible reviews)", () => {
  const catalog = [game("a", "A", { created_at: iso(1) }), game("b", "B", { created_at: iso(30) }), game("c", "C", { created_at: null }), game("d", "D", { created_at: "garbage" })];

  it("new games come only from real created_at dates; nothing is invented", () => {
    expect(newGameItems(catalog).map((i) => i.key)).toEqual(["g:a", "g:b"]);
    expect(newGameItems(catalog).every((i) => i.source_kind === "catalog" && i.version === null)).toBe(true);
  });

  it("paging through a merged v7 feed returns every item once, in order", () => {
    const reviews = Array.from({ length: 23 }, (_, i) => rev(i + 1, "a", iso(2 + i)));
    const cat = newGameItems(catalog);
    const serverPage = (c: FeedCursor | null, limit: number) => {
      const k = reviewCursorAfter(c);
      const sorted = [...reviews].sort((x, y) => (y.updated_at.localeCompare(x.updated_at) || y.user_id.localeCompare(x.user_id)));
      return sorted.filter((r) => !k || r.updated_at < k.at || (!!k.user && r.updated_at === k.at && r.user_id < k.user)).slice(0, limit);
    };
    let cursor: FeedCursor | null = null; let shown: FeedItem[] = []; let pages = 0;
    do {
      const rs = serverPage(cursor, 5);
      const pg = v7Page({ catalog: cat, reviews: rs.map(reviewToItem), reviewsFull: rs.length >= 5, cursor, limit: 5 });
      shown = mergePages(shown, pg.items); cursor = pg.next; pages++;
    } while (cursor && pages < 50);
    expect(shown.length).toBe(25);
    expect(new Set(shown.map((i) => i.key)).size).toBe(25);
    expect([...shown].sort(compareFeed)).toEqual(shown);
  });

  it("review cursor: exact keyset after a review, strictly older after a catalog item", () => {
    expect(reviewCursorAfter({ at: iso(1), key: `r:${U(7)}:hellvault` })).toEqual({ at: iso(1), user: U(7), game: "hellvault" });
    expect(reviewCursorAfter({ at: iso(1), key: "g:hellvault" })).toEqual({ at: iso(1) });
    expect(reviewCursorAfter(null)).toBeNull();
  });
});

describe("draft v9 answers", () => {
  it("parseFeed keeps well-formed rows, drops the rest, only https sources", () => {
    const pg = parseFeed({
      items: [
        { key: "n:000000000001", kind: "update", at: iso(5), game_id: "a", title: "1.2", version: "1.2.0", source_url: "https://github.com/x/y/releases/tag/1.2.0", source_kind: "github_release", author: { id: U(1), username: "dev" } },
        { key: "n:000000000002", kind: "patch_notes", at: iso(4), game_id: "a", title: "p", source_url: "javascript:alert(1)", source_kind: "owner" },
        { key: "bad", kind: "rumour", at: iso(3), game_id: "a" },
        { kind: "update", at: iso(3), game_id: "a" },
      ],
      next: { at: iso(4), key: "n:000000000002" },
    });
    expect(pg.items.map((i) => i.kind)).toEqual(["update", "patch-notes"]);
    expect(pg.items[0].author?.username).toBe("dev");
    expect(pg.items[1].source_url).toBeNull();
    expect(pg.next).toEqual({ at: iso(4), key: "n:000000000002" });
    expect(parseFeed(null)).toEqual({ items: [], next: null });
    expect(httpsOnly("http://example.com")).toBeNull();
  });

  it("latest version: the newest published update that names one, otherwise none", () => {
    const g = parseGameNews({ items: [
      { id: 1, kind: "update", title: "Old", version: "1.0.0", published_at: iso(1) },
      { id: 2, kind: "update", title: "New", version: "1.1.0", published_at: iso(9), status: "retracted" },
      { id: 3, kind: "patch_notes", title: "Notes", version: "1.0.1", published_at: iso(8) },
      { id: 4, kind: "update", title: "No version", published_at: iso(7) },
    ], next: null, can_publish: true });
    expect(g.canPublish).toBe(true);
    expect(latestVersion(g.items)?.version).toBe("1.0.0");
    expect(latestVersion(parseGameNews({ items: [{ id: 5, kind: "announcement", title: "Hi", published_at: iso(1) }] }).items)).toBeNull();
  });
});
