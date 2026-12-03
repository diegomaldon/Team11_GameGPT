#!/usr/bin/env python3
"""Re-verify Row Level Security on the hosted database from a second account (TM11-91).

Connects with DATABASE_URL (the Session pooler URI), then, inside one
transaction that is always rolled back, switches to the `authenticated` role
with the JWT claims of a *simulated* second account: a fresh user id that owns
nothing and has no users row. That is how any other signed-in user's reads and
writes on existing rows look to the database. It can't insert rows of its own
(the foreign key to users fails), so writes under its own id are covered by
the grant check in 5 instead. It checks:

  1. every public table has RLS enabled;
  2. as the second account, no other user's rows are visible in any user table,
     and recommendations of other users' queries aren't either;
  3. as the second account, UPDATE and DELETE on those tables touch 0 rows, and
     inserting a row in another user's name is refused;
  4. as `anon`, no user row is visible at all;
  5. neither `anon` nor `authenticated` holds TRUNCATE, REFERENCES or TRIGGER on
     any public table, `anon` holds no table privilege at all, and
     `authenticated` can only read the tables the API writes
     (20261202130000_least_privilege_grants.sql);
  6. `anon` can't execute any function in public.

Nothing is written: the write attempts run inside the transaction, which is
rolled back, and RLS should stop them anyway. TRUNCATE is checked as a
privilege, never attempted.

    python scripts/verify_rls.py        # exit 0 = all pass, 1 = a check failed

Exit 2 when DATABASE_URL is missing or the database isn't the hosted schema.
"""
from __future__ import annotations

import json
import os
import sys
from uuid import uuid4

# Tables keyed on the owning user, and the column that holds them.
USER_TABLES = {
    "users": "user_id",
    "user_profiles": "id",
    "platform_accounts": "user_id",
    "owned_games": "user_id",
    "queries": "user_id",
    "recommendation_feedback": "user_id",
    "library_imports": "user_id",
    "unmatched_import_titles": "user_id",
}


# Written only by the API (as service_role); the Data API may read them, never write.
READ_ONLY = ("users", "owned_games", "queries", "recommendation_feedback",
             "recommendations", "games")


class Checks:
    def __init__(self) -> None:
        self.failed = 0

    def check(self, ok: bool, what: str) -> None:
        print(f"{'PASS' if ok else 'FAIL'}  {what}")
        self.failed += not ok


def _existing(cur, tables) -> list[str]:
    cur.execute("select table_name from information_schema.tables "
                "where table_schema = 'public' and table_name = any(%s)", (list(tables),))
    found = {r[0] for r in cur.fetchall()}
    return [t for t in tables if t in found]


def _as(cur, role: str, sub: str | None) -> None:
    cur.execute(f"set local role {role}")
    claims = {"role": role, **({"sub": sub} if sub else {})}
    cur.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
    cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (sub or "",))


def run(conn) -> int:
    c = Checks()
    second = str(uuid4())
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.games') is not null and exists ("
                    "select 1 from information_schema.columns where table_schema = 'public' "
                    "and table_name = 'users' and column_name = 'user_id')")
        if not cur.fetchone()[0]:
            print("verify_rls: this isn't the hosted Supabase schema.")
            return 2

        # 1. RLS on every table
        cur.execute("select c.relname, c.relrowsecurity from pg_class c "
                    "join pg_namespace n on n.oid = c.relnamespace "
                    "where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1")
        for table, rls in cur.fetchall():
            c.check(rls, f"RLS enabled on public.{table}")

        tables = _existing(cur, USER_TABLES)
        # Owner-side counts, so "0 visible" means something.
        owned = {}
        for t in tables:
            cur.execute(f'select count(*) from public."{t}"')
            owned[t] = cur.fetchone()[0]
        cur.execute("select count(*) from public.recommendations")
        owned["recommendations"] = cur.fetchone()[0]
        cur.execute("select user_id from public.users limit 1")
        row = cur.fetchone()
        victim = str(row[0]) if row else None

        # 2 + 3. as a second signed-in account
        cur.execute("savepoint second_account")
        _as(cur, "authenticated", second)
        for t in [*tables, "recommendations"]:
            cur.execute(f'select count(*) from public."{t}"')
            seen = cur.fetchone()[0]
            c.check(seen == 0, f"second account sees 0 of {owned[t]} rows in public.{t}")
        for t in tables:
            col = USER_TABLES[t]
            for verb, sql in (("update", f'update public."{t}" set {col} = {col}'),
                              ("delete", f'delete from public."{t}"')):
                cur.execute("savepoint attempt")
                try:
                    cur.execute(sql)
                    touched = cur.rowcount
                except Exception:  # noqa: BLE001 - a refusal is a pass
                    touched = 0
                cur.execute("rollback to savepoint attempt")
                c.check(touched == 0, f"second account's {verb} on public.{t} touches 0 rows")
        if victim:
            cur.execute("savepoint attempt")
            try:
                cur.execute("insert into public.queries (user_id, query_text) values (%s, 'x')",
                            (victim,))
                refused = False
            except Exception as exc:  # noqa: BLE001
                refused = "row-level security" in str(exc) or "permission denied" in str(exc)
            cur.execute("rollback to savepoint attempt")
            c.check(refused, "second account can't insert a query in another user's name")
        cur.execute("rollback to savepoint second_account")

        # 4. as anon
        cur.execute("savepoint anon")
        _as(cur, "anon", None)
        for t in [*tables, "recommendations"]:
            cur.execute("savepoint attempt")
            try:
                cur.execute(f'select count(*) from public."{t}"')
                seen = cur.fetchone()[0]
            except Exception:  # noqa: BLE001 - permission denied is a pass
                seen = 0
            cur.execute("rollback to savepoint attempt")
            c.check(seen == 0, f"anon sees no rows in public.{t}")
        cur.execute("rollback to savepoint anon")

        # 5. table privileges
        cur.execute("select table_name, grantee, privilege_type "
                    "from information_schema.role_table_grants where table_schema = 'public' "
                    "and grantee in ('anon', 'authenticated') order by 1, 2, 3")
        grants = cur.fetchall()
        risky = [g for g in grants if g[2] in ("TRUNCATE", "REFERENCES", "TRIGGER")]
        c.check(not risky, "no TRUNCATE/REFERENCES/TRIGGER for anon or authenticated"
                + (f" (found {len(risky)}, e.g. {risky[0][1]} {risky[0][2]} on {risky[0][0]})"
                   if risky else ""))
        anon = [g for g in grants if g[1] == "anon"]
        c.check(not anon, "anon holds no table privilege in public"
                + (f" (found {len(anon)}, e.g. {anon[0][2]} on {anon[0][0]})" if anon else ""))
        # Policies on these only check user_id = auth.uid(), so a write grant would let
        # a user attach rows to another's recommendation or platform account (PR #82).
        writes = [g for g in grants if g[1] == "authenticated"
                  and g[2] in ("INSERT", "UPDATE", "DELETE") and g[0] in READ_ONLY]
        c.check(not writes, "authenticated can only read users, owned_games, queries, "
                "recommendation_feedback, recommendations and games"
                + (f" (found {len(writes)}, e.g. {writes[0][2]} on {writes[0][0]})"
                   if writes else ""))

        # 6. functions
        cur.execute("select p.oid::regprocedure::text from pg_proc p "
                    "join pg_namespace n on n.oid = p.pronamespace "
                    "where n.nspname = 'public' and p.prokind = 'f' "
                    "and has_function_privilege('anon', p.oid, 'execute') "
                    "and not exists (select 1 from pg_depend d where d.objid = p.oid "
                    "and d.deptype = 'e') order by 1")
        fns = [r[0] for r in cur.fetchall()]
        c.check(not fns, "anon can execute no function in public"
                + (f" (can: {', '.join(fns)})" if fns else ""))
    conn.rollback()
    print(f"\n{c.failed} check(s) failed" if c.failed else "\nall checks passed")
    return 1 if c.failed else 0


def main() -> int:
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("verify_rls: DATABASE_URL is not set.")
        return 2
    import psycopg
    with psycopg.connect(dsn) as conn:
        return run(conn)


if __name__ == "__main__":
    sys.exit(main())
