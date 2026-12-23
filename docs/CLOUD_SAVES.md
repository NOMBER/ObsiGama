# Cloud Saves: initial design (Stage VI, experimental)

Status: **design only**. Nothing of this is implemented or deployed. Decisions here are provisional and must be
re-checked against measured save sizes before Stage VI starts.

## Goals and non-goals

- Optional per game and per player: off by default; the game must opt in (SDK capability) and the player must allow it.
- Games keep working offline and without ObsiGama; the local save is always the source the game runs from.
- No silent overwrite: conflicts are shown to the player.
- Fits the Free plan for the first 1,000 players (see `docs/SUPABASE_BUDGET.md`).
- Not a sync engine for the vault, not for notes, not for other plugins' data.

## Shape

- A game hands the SDK an opaque save blob (JSON or bytes) plus a small summary (`label`, `playtimeMs`, `progress`).
- The SDK compresses (gzip via `CompressionStream` where available, otherwise store as is), computes SHA-256, and asks
  the hub to upload. The hub never inspects the content.
- Storage: private bucket `saves`, path `<user id>/<game id>/<slot>/<sha256>.bin`, RLS: owner only. Max size per file
  (proposal) 256 KB compressed; max 3 slots per game; keep the last 2 versions per slot.
- Metadata table `cloud_saves(user_id, game_id, slot, version, sha256, size, summary jsonb, device_label, created_at)`,
  written only through RPCs (`save_begin`, `save_commit`, `save_list`), never directly.

## Conflicts

Each upload carries `base_version` (the version this device last downloaded or uploaded).

- `base_version` = server's latest → accepted as `latest + 1`.
- Otherwise → stored as a **conflict copy**; the hub shows both summaries (time, device label, playtime, progress)
  and the player chooses which one the game loads. Nothing is deleted automatically.

## Privacy and security

- Private bucket, signed URLs with short expiry for downloads, uploads through RPC-issued paths only.
- Size and rate limits enforced in SQL (per user per day).
- Saves may contain anything a game writes; the consent dialog says so. Account deletion removes saves.

## Open questions (measure first)

1. Real save sizes of HELLVAULT and Mini Old Games (current `data.json` sizes, compressed).
2. Whether 256 KB / 3 slots / 2 versions fits 1,000 players in 1 GB storage (≈ 1,000 × 2 games × 3 × 2 × 40 KB
   ≈ 480 MB at 40 KB average; tight at larger saves).
3. Mobile: `CompressionStream` availability on iOS Obsidian.
4. Whether the SDK should expose cloud saves at all for games that already sync their files with Obsidian Sync.
