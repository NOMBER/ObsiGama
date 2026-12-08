# News & community feed (Stage IV-A)

## What users see

- **News** (left navigation, after Home): one feed, newest first, 20 items per page with "Load more" (no infinite
  scroll, no polling, no request while Online / sync is off).
  - Item types: new game in the catalog, game update, patch notes, official announcement, player review (posted or
    edited; "edited" when changed more than a minute after posting).
  - Filters: All / Game news / Player reviews, plus "Friends only" (reviews by accepted friends) and "My library"
    (games in my library). They combine; "Friends only" always means reviews.
  - Cards: game icon + name, type, title, date, author or verified source, summary (long text folds at 280
    characters), links to the game, its Updates tab, the full review list or the author's profile.
- **Game page → Updates**: latest published version (only an `update` entry that names a version; nothing is
  guessed), release history, patch notes, announcements, dates and the source link. A fixed note says published
  versions are **not compared** with the version installed in the vault; there is no "Update available".
  A "Latest news" block (2 items) sits on About.
- **Profile → Reviews**: the author's reviews the viewer may see (10 per page). **Game → Reviews**: All / Friends.
- **Home**: "Latest news" (3 items, same cached page as News). Bell notifications are unchanged and separate.

## Where data comes from

| Item | Production v7 (today) | After draft v9 |
|---|---|---|
| New game | `games.created_at` from the catalog the hub already loads (no extra request) | `get_feed` (same source) |
| Review | direct `reviews` select with `profiles` embed; **RLS `can_view_reviews`** decides visibility | `get_feed`, same rule inside |
| Update / patch notes / announcement | not available: the feed says "needs a server update" | `game_news` via `get_feed` / `get_game_news` |

Privacy: the client never filters for privacy itself; it only shows what the server returns. On v7 the reviews table
is readable only through the Stage I policy "reviews visible" (author, public profile, `reviews_public`, accepted
friend). v9's `get_feed` is `security definer` and applies `can_view_reviews()` per row, plus listed games only.

## Caching and invalidation

- Cache keys `feed:`, `gnews:`, `ureviews:`, `greviews:` in the per-server + per-account `RequestCache` (60 s).
- Posting / editing / deleting my review → `data.reviewsChanged()` drops feed, profile and review caches; saving
  news → `data.newsChanged()`. Screen state kept between renders is tied to `data.stamp`, which changes on every
  invalidation and account switch and is unique across views, so nothing from account A shows for account B.
- Pagination: keyset `(at, key)` with keys `g:<game>`, `n:<12-digit id>`, `r:<user>:<game>`; pages are merged by key
  (no duplicates even if an item moves between pages).

## Publishing (owner / authorized developer only)

- Who: the game's `developer_id`, or a row in `news_editors` (game-specific or all games). `news_editors` has no
  client grant: the owner adds rows with SQL; a future Developer Center can manage it through a new RPC.
- How: the Updates tab shows "New post" **only** when the server answers `can_publish = true`; every write goes
  through `upsert_game_news` / `retract_game_news`, which check permissions on the server.
- Sources: a post by the owner/developer, or a release of the game's **official repository** (`games.repo_url`;
  the server refuses any other GitHub URL for `github_release`), always with an https source link.
- No scraping, no GitHub / Discord / web polling, no tokens, no `service_role` in the client.
- Limits: 20 new posts and 60 writes per user per 24 h; title 3–120, summary ≤ 300, text ≤ 8000, version
  `^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$`, no future dates.
- Dedupe: one live post per game + source link and per game + kind + version; a replay returns the same id.
- Retract instead of delete: readers stop seeing it, publishers still see it and can restore it by editing.

## Cost (free tier)

Nothing is fanned out per follower; the feed is computed on read from three indexed sources, each limited to one
page. New games need no rows at all. The hub requests the feed only when News or Home is opened.
