# Final security and privacy review (TM11-91)

Reviewed 2026-12-01 against `main` at `e06e683` and the hosted Supabase project. Each
finding is either **fixed**, **fix ready** (the change is in this PR and needs applying),
or **accepted** with the reason written down. Earlier accepted risks are in
[security-notes.md](security-notes.md).

| AC | Result |
|----|--------|
| RLS re-verified from a second account | **Pass.** `scripts/verify_rls.py` on hosted: a second account sees and changes 0 rows of another user's, and can't write in their name. Grants: F1 |
| No secrets in the client bundle, logs or repo history | **Pass**, see [Checks that found nothing](#checks-that-found-nothing) |
| No user data sent beyond the documented model and metadata providers | **Pass**, see [Where user data goes](#where-user-data-goes) |
| Findings closed or accepted with written justification | below |

## Findings

| # | Severity | Finding | Status |
|---|----------|---------|--------|
| F1 | Medium | `anon` and `authenticated` hold every privilege on every public table, `TRUNCATE` included, and `EXECUTE` on every function | **Fix ready**: `20261202130000_least_privilege_grants.sql` |
| F2 | Medium | Hosted is missing three migrations | **Fix ready**: run them (below) |
| F3 | Low | `anon` can execute 5 public functions | **Fixed by F1** |
| F4 | High for a real deployment | The API has no authorization: every route acts as `DEV_USER_ID` | **Accepted for the course demo**; follow-up story needed |
| F5 | Low | `platform_accounts.access_token` would store tokens in plaintext | **Accepted**: no token is stored today |
| F6 | Low | Duplicate-email user enumeration | **Accepted** earlier, [security-notes.md](security-notes.md) |

### F1: over-broad grants (fix ready)
`20260915120300_rls_and_grants.sql` says "anon gets nothing", but it only ever *added*
grants. Supabase's default privileges had already given `anon` and `authenticated`
everything on every public table, so hosted has 63 privileges for `anon`, and 54 of them
across both roles are `TRUNCATE`, `REFERENCES` or `TRIGGER`.

**Impact today:** RLS still holds. `verify_rls.py` shows no row of another user is
visible, updatable or deletable. The Data API (PostgREST) has no way to send `TRUNCATE`,
so this isn't exploitable through the web app. But `TRUNCATE` isn't subject to RLS, and
the grants are far wider than the schema was designed to allow.

**Fix:** the migration revokes everything from `anon`, then re-grants `authenticated`
exactly the list the earlier migrations give, plus `EXECUTE` on `delete_my_account()`.
Future objects created by `postgres` get no default privileges for either role.

**Verified on hosted as a dry run:** the migration was applied inside a transaction,
checked, then rolled back.
- Everything the app uses still works:
  - the web app's `platform_accounts` reads and writes
  - `delete_my_account()`
  - `user_profiles`
  - the `service_role` grants
- All of `verify_rls.py` passes.
- After the rollback the original grants were back, so nothing persisted.

**To apply:** run it in the Supabase SQL Editor, then run `verify_rls.py`, which should
exit 0.

### F2: migration drift on hosted (fix ready)
Probing hosted for each migration's objects found three not applied:

| Migration | Missing on hosted | Effect |
|-----------|-------------------|--------|
| `20260914120000_user_profiles.sql` | the `select_own` and `update_own` policies | users can't read or edit their own profile through the Data API. It fails closed, so nothing leaks |
| `20261004120000_library_import_matching.sql` | `library_imports`, `unmatched_import_titles` | the library import report that `repositories.record_import` writes fails on hosted |
| `20261018120000_game_embeddings_hnsw_index.sql` | the HNSW index | search does a full scan: a latency issue, not a security one |

Each one is guarded and safe to rerun. Run them in filename order in the SQL Editor,
**before** F1's migration. That way F1 grants `library_imports`, which only exists once
the second one has run.

### F3: anon can execute public functions (fixed by F1)
On hosted, `anon` can execute five functions. None is exploitable today:

| Function | Why it's safe now |
|----------|-------------------|
| `account_data_footprint(uuid)` | `SECURITY INVOKER`; it reads `auth.users`, which `anon` can't, so it errors |
| `delete_my_account()` | `SECURITY DEFINER`, but raises when `auth.uid()` is null |
| `handle_new_user()` | a trigger function; it can't be called directly |
| `auth_provider_of(jsonb)` | pure, `IMMUTABLE` |
| `set_updated_at()` | a trigger function; it can't be called directly |

F1's migration revokes `EXECUTE` on all of them from `anon`, `authenticated` and
`PUBLIC`, then grants back only `delete_my_account()` to `authenticated`.

### F4: the API acts as one configured user (accepted for the demo)
Every API router uses `DEV_USER_ID`. The middleware reads `sub` from a bearer token but
doesn't verify it ([OBSERVABILITY.md](OBSERVABILITY.md#auth-is-not-an-authorization-claim)).
So on the hosted demo, everyone who uses the site, signed in or not, shares one library,
one search history and one set of feedback. Anyone with the API URL can read and write
them too.

**Why it's accepted for now:**
- The deployment is a course demo with one demo account.
- It holds no real user's data: the library is the seeded demo library, and
  `seed_demo.py --hosted --reset` (TM11-22) puts it back after each session.
- Searches are free text about games. The LLM providers receive only the text, never
  who sent it.

**Not acceptable for real users.** The fix is for the API to verify the Supabase JWT
(the project JWT secret or JWKS) and take `user_id` from `sub` in every router. RLS and
the per-user queries are already in place for when it does. This should be its own
story.

### F5: plaintext access_token column (accepted)
`platform_accounts.access_token` is marked `SECURITY DEBT` in the schema. Nothing
writes to it today:
- `persistSteamLink` and `persistXboxLink` (`web/lib/account/`) upsert only the platform
  user id, the import method and the link time.
- Hosted has 0 `platform_accounts` rows.

Move it to Supabase Vault before anything stores a real token.

## Checks that found nothing
- **Repo history:** all 316 commits were searched for Google, Anthropic, OpenAI and
  Supabase secret keys, GitHub tokens, private keys, JWTs and Postgres URLs with a
  password.
  - Matches: one JWT with no role claim, and Postgres URLs that are all `localhost`
    defaults or the redaction tests' fake hosts (`db.abcdefg`, `db.internal`).
  - No `.env` file has ever been committed; `.env*` is gitignored.
  - The early `eng.txt` password was scrubbed from history and rotated on 2026-11-17.
- **Client bundle:** `next build`'s 44 client files under `.next/static` were searched for
  the actual values of every server-only secret set locally (`DATABASE_URL`,
  `GEMINI_API_KEY`) and for the key patterns above.
  - Nothing found, and the bundle contains no JWT at all.
  - Next.js only inlines `NEXT_PUBLIC_*` variables. Those are the API URL and the
    Supabase URL and anon key, which are public by design.
  - The server-only secrets `STEAM_LINK_SECRET` and the `XBOX_CLIENT_*` pair are read
    only by the `app/api/*` route handlers, through `lib/auth/steamLink.ts` and
    `xboxConfigFromEnv()` in `lib/auth/xbox.ts`. Even if a client module imported one,
    it would get `undefined`, since only `NEXT_PUBLIC_*` variables are inlined.
- **Logs:**
  - No log line includes the search text, an email address or a token.
  - The redaction filter (TM11-20, 20 tests in CI) strips keys, JWTs and DSN passwords
    from every record.
  - Sentry runs with `send_default_pii=False` and a `before_send` redactor.
- **RLS:** every public table has RLS on (9 of 9). As a second account, a fresh user id
  that owns nothing, `verify_rls.py` showed:

  | Check | Result |
  |-------|--------|
  | other users' rows visible | 0 of 1 `users`, 1 `user_profiles`, 6 `queries`, 18 `recommendations` |
  | updates and deletes on user tables | 0 rows touched |
  | inserting a query in another user's name | refused |
  | rows visible to `anon` | none |

## Where user data goes

| Destination | What is sent | Documented in |
|-------------|--------------|---------------|
| Google Gemini (`generativelanguage.googleapis.com`), or Anthropic as the fallback | the search text and up to N candidate games' public catalogue fields (title, genres, tags, description, score). No user id, email or library: owned games are filtered out before the prompt is built | [llm-ranking.md](llm-ranking.md) |
| Steam Web API (`api.steampowered.com`) | the Steam ID the user linked, to read their library | [steam-library.md](steam-library.md) |
| Steam OpenID (`steamcommunity.com`) | the sign-in round trip, started by the user | [auth-steam-openid.md](auth-steam-openid.md) |
| Microsoft / Xbox Live (`login.microsoftonline.com`, `*.auth.xboxlive.com`, `titlehub.xboxlive.com`) | the OAuth round trip, and the token used once to read the library | [auth-xbox.md](auth-xbox.md) |
| Supabase | the database and auth | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Sentry (only if `SENTRY_DSN` is set) | error events, without PII, redacted | [OBSERVABILITY.md](OBSERVABILITY.md) |
| Steam store, SteamSpy, RAWG, IGDB | nothing about users; catalogue scripts only | [RUNBOOK.md](RUNBOOK.md) |

No other outbound host appears in `api/`, `web/` or `scripts/`.

## Rerunning the review
```bash
python scripts/verify_rls.py            # DATABASE_URL = the Session pooler URI; exit 0 = pass
```
It needs nothing but the database. Nothing it does persists: it runs in one transaction
that's always rolled back, and it checks `TRUNCATE` as a privilege rather than trying it.
