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
-- schema was designed to allow. This sets them to exactly that design:
--
--   anon           nothing on any table or function in public
--   authenticated  the grants the earlier migrations list, and no more:
--                    users, platform_accounts, owned_games, queries,
--                    recommendation_feedback   select, insert, update, delete
--                    recommendations, games    select
--                    user_profiles             select, update
--                    library_imports,
--                    unmatched_import_titles   select
--                  and EXECUTE on delete_my_account() only
--   service_role   unchanged (the API and scripts connect as it, or as postgres)
--
-- Future tables and functions created by postgres get no privileges for anon
-- or authenticated by default; each migration grants what it needs, as they
-- already do. Hosted shape only, and safe to rerun.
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

  foreach t in array array['users', 'platform_accounts', 'owned_games', 'queries',
                           'recommendation_feedback'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
  grant select on public.recommendations, public.games to authenticated;
  grant select, update on public.user_profiles to authenticated;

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
