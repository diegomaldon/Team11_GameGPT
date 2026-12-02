-- =============================================================================
-- GameGPT :: 20261202130000 :: least-privilege table and function grants
-- TM11-91 Final security and privacy review, finding F1
-- =============================================================================
--
-- 20260915120300_rls_and_grants.sql says "anon gets nothing", but it only ever
-- added grants. Supabase's default privileges had already given anon and
-- authenticated every privilege on every public table, TRUNCATE, REFERENCES and
-- TRIGGER included, and EXECUTE on every function. RLS still scoped every row
-- (scripts/verify_rls.py: a second account sees and changes nothing of
-- another's). But TRUNCATE isn't subject to RLS, and the grants weren't what the
-- schema was designed to allow. This sets them to what the app actually uses:
--
--   anon           nothing on any table or function in public
--   authenticated  platform_accounts         select, insert, update, delete
--                    (the web app links and unlinks accounts through the Data API)
--                  user_profiles             select, update
--                  users, owned_games, queries, recommendation_feedback,
--                  recommendations, games,
--                  library_imports, unmatched_import_titles   select only
--                  and EXECUTE on delete_my_account() only
--   service_role   unchanged (the API and scripts connect as it, or as postgres)
--
-- Why the others are read-only (PR #82 review): their policies only check
-- user_id = auth.uid(), so with write grants a signed-in user could insert
-- feedback on someone else's recommendation, rewrite their own feedback around
-- TM11-83's first-wins rule, attach owned_games to another user's platform
-- account, or edit their users.email. Nothing in web/ writes them; the API does,
-- as service_role.
--
-- Future tables and functions get no privileges for anon or authenticated by
-- default; each migration grants what it needs, as they already do. `alter
-- default privileges` only covers objects created by the role that runs this
-- migration (postgres in the SQL Editor), so run later migrations as that role
-- too. Hosted shape only, and safe to rerun.
-- =============================================================================

do $$
declare
  t text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'user_id'
  ) then
    return;  -- the local 0001_init.sql slice has no anon or authenticated roles to fix
  end if;

  revoke all on all tables    in schema public from anon, authenticated;
  revoke all on all sequences in schema public from anon, authenticated;
  revoke all on all functions in schema public from anon, authenticated, public;

  grant select, insert, update, delete on public.platform_accounts to authenticated;
  grant select, update on public.user_profiles to authenticated;
  grant select on public.users, public.owned_games, public.queries,
                  public.recommendation_feedback, public.recommendations, public.games
    to authenticated;

  -- Created by 20261004120000, which hosted may not have yet.
  foreach t in array array['library_imports', 'unmatched_import_titles'] loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;

  grant execute on function public.delete_my_account() to authenticated;

  alter default privileges in schema public revoke all on tables    from anon, authenticated;
  alter default privileges in schema public revoke all on sequences from anon, authenticated;
  alter default privileges in schema public revoke all on functions from anon, authenticated, public;
end
$$;
