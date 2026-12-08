-- Migration 7 rollback (without restoring a backup). Deletes NO user data.
-- Removes: the avatar trigger, the two catalog checks, ingest_batch_v2 (hub 1.2.0 then falls back to ingest_batch).
-- Keeps on purpose:
--   * play_sessions.runs and duration_ms bigint (narrowing back could fail or lose play time),
--   * the new read-only functions and server_config (unused by 1.1),
--   * review privacy (reviews_public, the "reviews visible" policy, privacy-aware get_game_reviews):
--     rolling it back would expose reviews of friends-only profiles again.
-- Tested by scripts/rehearse-migration.sh (data unchanged, ingest_batch works, migration 7 re-applies).
begin;
drop trigger if exists profiles_check_avatar on public.profiles;
alter table public.games drop constraint if exists games_launch_command_check;
alter table public.games drop constraint if exists games_icon_url_check;
drop function if exists public.ingest_batch_v2(text, int, jsonb, jsonb);
commit;
