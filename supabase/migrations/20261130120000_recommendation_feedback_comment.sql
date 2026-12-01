-- =============================================================================
-- GameGPT :: 20261130120000 :: recommendation_feedback comment + one per result
-- TM11-83 Feedback persistence and idempotency (REQ016)
-- AC: feedback written with feedbackType and createdAt
-- AC: one feedback per recommendation enforced at the database level
-- AC: comment stored alongside the rating
-- =============================================================================
--
-- Two shapes of recommendation_feedback exist (see api/db/schema.py):
--
--   hosted  20260915120200_create_core_tables.sql: recommendation_id, user_id,
--           feedback_type (enum) and created_at, with the unique key
--           recommendation_feedback_rec_user_key (recommendation_id, user_id).
--           Only the comment is missing.
--   local   0001_init.sql: query_id, rank and a thumbs `vote`, with no unique
--           key, so a second click on the same result added a second row.
--
-- Each block is guarded on its shape's own column, so the file is a no-op on
-- the other shape and safe to rerun on either.
--
-- comment: optional free text, at most 500 characters, NULL when none given.
-- Local only: feedback_type takes the same three values as the hosted enum,
-- `vote` becomes optional (TM11-82 retires the thumbs), and a thumbs-down
-- already stored is read as NOT_INTERESTED, the same mapping POST
-- /api/feedback uses for an old `vote: "down"` request.
--
-- Before the local unique key is added, any repeat feedback on the same
-- (query_id, rank) is deleted, keeping the earliest row: the first submission
-- is the one that counts, as the API's "first wins" rule says. Only a dev
-- database where someone clicked twice has such rows.
-- =============================================================================

-- ---------- hosted ----------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'recommendation_feedback'
      and column_name = 'recommendation_id'
  ) then
    alter table public.recommendation_feedback
      add column if not exists comment text;

    if not exists (
      select 1 from pg_constraint
      where conname = 'recommendation_feedback_comment_length'
    ) then
      alter table public.recommendation_feedback
        add constraint recommendation_feedback_comment_length
        check (comment is null or char_length(comment) <= 500);
    end if;

    comment on column public.recommendation_feedback.comment is
      'Optional free-text note with the feedback, at most 500 characters (TM11-83).';
  end if;
end
$$;

-- ---------- local (0001_init.sql) ----------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'recommendation_feedback'
      and column_name = 'vote'
  ) then
    alter table public.recommendation_feedback
      add column if not exists feedback_type text,
      add column if not exists comment text;

    alter table public.recommendation_feedback
      alter column vote drop not null;

    if not exists (
      select 1 from pg_constraint
      where conname = 'recommendation_feedback_type_check'
    ) then
      alter table public.recommendation_feedback
        add constraint recommendation_feedback_type_check
        check (feedback_type in ('NOT_INTERESTED', 'ALREADY_PLAYED', 'WISHLISTED'));
    end if;

    if not exists (
      select 1 from pg_constraint
      where conname = 'recommendation_feedback_comment_length'
    ) then
      alter table public.recommendation_feedback
        add constraint recommendation_feedback_comment_length
        check (comment is null or char_length(comment) <= 500);
    end if;

    if not exists (
      select 1 from pg_constraint
      where conname = 'recommendation_feedback_has_rating'
    ) then
      alter table public.recommendation_feedback
        add constraint recommendation_feedback_has_rating
        check (vote is not null or feedback_type is not null);
    end if;

    update public.recommendation_feedback
      set feedback_type = 'NOT_INTERESTED'
      where vote = 'down' and feedback_type is null;

    -- First wins: keep the earliest row for each result, then key on it.
    delete from public.recommendation_feedback f
      using public.recommendation_feedback earlier
      where f.query_id = earlier.query_id
        and f.rank = earlier.rank
        and (earlier.created_at, earlier.id) < (f.created_at, f.id);

    create unique index if not exists recommendation_feedback_query_rank_key
      on public.recommendation_feedback (query_id, rank);

    comment on column public.recommendation_feedback.feedback_type is
      'NOT_INTERESTED, ALREADY_PLAYED or WISHLISTED, as the hosted enum (TM11-83).';
    comment on column public.recommendation_feedback.comment is
      'Optional free-text note with the feedback, at most 500 characters (TM11-83).';
  end if;
end
$$;
