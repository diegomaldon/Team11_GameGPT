-- =============================================================================
-- GameGPT :: 20261202120000 :: scheduled incremental catalogue refresh
-- TM11-100 Scheduled incremental catalogue refresh
-- AC: scheduled job pulls new and changed titles
-- AC: only changed rows re-embedded
-- AC: run history visible
-- AC: safe alongside user traffic
-- =============================================================================
--
-- Hosted shape only (public.games keyed on game_id). On the local 0001_init.sql
-- slice the block is a no-op, and the file is safe to rerun on either.
--
-- games.metadata_checked_at: when scripts/refresh_catalogue.py last fetched this
--   game from Steam, changed or not. updated_at only moves when the row's data
--   changes (the ingest's IS DISTINCT FROM upsert), so it can't say which games
--   are stalest; this can. NULL means never checked by the refresh.
--
-- catalogue_refresh_runs: one row per run, written by the job itself, so the
--   run history is visible in the database as well as in the Actions log.
--   Service role only: RLS is on with no policies, so anon and authenticated
--   users can't read or write it.
-- =============================================================================

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'games' and column_name = 'game_id'
  ) then
    alter table public.games
      add column if not exists metadata_checked_at timestamptz;

    comment on column public.games.metadata_checked_at is
      'Last time the scheduled refresh fetched this game from Steam, changed or not (TM11-100).';

    -- The refresh picks the stalest Steam games first.
    create index if not exists games_metadata_checked_at_idx
      on public.games (metadata_checked_at nulls first)
      where steam_appid is not null;

    create table if not exists public.catalogue_refresh_runs (
      run_id        uuid primary key default extensions.gen_random_uuid(),
      started_at    timestamptz not null default now(),
      finished_at   timestamptz,
      status        text not null default 'running'
                    check (status in ('running', 'succeeded', 'failed')),
      trigger       text not null default 'manual',
      checked       integer not null default 0,
      new_found     integer not null default 0,
      inserted      integer not null default 0,
      updated       integer not null default 0,
      unchanged     integer not null default 0,
      rejected      integer not null default 0,
      gone          integer not null default 0,
      fetch_failed  integer not null default 0,
      embedded      integer not null default 0,
      embed_failed  integer not null default 0,
      error         text
    );

    create index if not exists catalogue_refresh_runs_started_at_idx
      on public.catalogue_refresh_runs (started_at desc);

    alter table public.catalogue_refresh_runs enable row level security;

    comment on table public.catalogue_refresh_runs is
      'One row per scheduled catalogue refresh (TM11-100). Service role only.';
  end if;
end
$$;
