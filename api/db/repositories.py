"""Async persistence helpers for the GameGPT slice.

Agent C owns this module. Every write goes through `api.db.connection()` (the
shared psycopg async connection from `pool.py`) and is retried up to two times
on a transient DB failure — the team's rainy-day scenario for a flaky Postgres.
Retries only fire on connection-level errors (OperationalError / InterfaceError);
a missing DATABASE_URL or a programming error propagates immediately so the
router can turn it into a structured response instead of looping pointlessly.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import TYPE_CHECKING, Any, Callable, Mapping, Sequence
from uuid import UUID

import psycopg
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from api.db import connection
from api.db.schema import catalogue_shape
from api.models import (
    FeedbackRequest,
    FeedbackResponse,
    GameDetail,
    HistoryEntry,
    HistoryRecommendation,
    LibraryItem,
    Recommendation,
)

if TYPE_CHECKING:  # runtime import would cycle through api.services.__init__
    from api.services.embedding_pipeline import GameEmbedding
    from api.services.title_matching import MatchReport

log = logging.getLogger("gamegpt.db")

# stop_after_attempt(3) == the initial try + up to 2 retries.
_RETRY = dict(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=0.1, max=1.0),
    retry=retry_if_exception_type((psycopg.OperationalError, psycopg.InterfaceError)),
    reraise=True,
)
# The same policy for reads outside this module (TM11-79's ownership read).
TRANSIENT_RETRY = _RETRY


def _as_uuid(value: Any) -> UUID | None:
    if value is None:
        return None
    return value if isinstance(value, UUID) else UUID(str(value))


# ──────────────────────── recommend history (TM11-64) ────────────────────────

# The two shapes name the same things differently (api/db/schema.py). Hosted
# results hold only the game_id: titles are read from games, never copied.
_SAVE_QUERY_SQL = {
    "hosted": "insert into public.queries (query_id, user_id, query_text) values (%s, %s, %s)",
    "legacy": "insert into queries (id, user_id, text) values (%s, %s, %s)",
}
_SAVE_RESULTS_SQL = {
    "hosted": "insert into public.recommendations (query_id, game_id, rank, explanation) "
              "values (%s, %s, %s, %s)",
    "legacy": "insert into recommendations (query_id, game_id, rank, title, reason) "
              "values (%s, %s, %s, %s, %s)",
}
# The user's latest queries first, then their results joined on. A query with
# no saved results still comes back, with nulls in the result columns. Each
# result's time is the row's own (TM11-69): generated_at hosted, created_at in
# the local slice, which has no generated_at column.
#
# TM11-85: paged by keyset. Queries are ordered (created_at desc, id desc), and a
# later page asks for those strictly before the last one it has, so a search
# saved mid-paging can't shift or repeat an entry. With no cursor, both cursor
# params are null and every query qualifies.
#
# TM11-87: optional filters on the query text (case-insensitive substring) and a
# created_at range [since, until). Each is a no-op when its params are null, and
# they sit inside the same subquery as the cursor, so filtered results page too.
_LIST_HISTORY_SQL = {
    "hosted": "select q.query_id, q.query_text, q.created_at, "
              "r.rank, r.game_id, g.title, r.explanation, g.steam_appid, r.generated_at "
              "from (select query_id, query_text, created_at from public.queries "
              "where user_id = %s "
              "and (%s::timestamptz is null or (created_at, query_id) < (%s::timestamptz, %s::uuid)) "
              "and (%s::text is null or query_text ilike %s escape '!') "
              "and (%s::timestamptz is null or created_at >= %s::timestamptz) "
              "and (%s::timestamptz is null or created_at < %s::timestamptz) "
              "order by created_at desc, query_id desc limit %s) q "
              "left join public.recommendations r on r.query_id = q.query_id "
              "left join public.games g on g.game_id = r.game_id "
              "order by q.created_at desc, q.query_id desc, r.rank",
    # The local slice still copies the title. Prefer the catalogue's, so both
    # shapes read the game's current title.
    "legacy": "select q.id, q.text, q.created_at, "
              "r.rank, r.game_id, coalesce(g.title, r.title), r.reason, g.steam_appid, "
              "r.created_at "
              "from (select id, text, created_at from queries "
              "where user_id = %s "
              "and (%s::timestamptz is null or (created_at, id) < (%s::timestamptz, %s::uuid)) "
              "and (%s::text is null or text ilike %s escape '!') "
              "and (%s::timestamptz is null or created_at >= %s::timestamptz) "
              "and (%s::timestamptz is null or created_at < %s::timestamptz) "
              "order by created_at desc, id desc limit %s) q "
              "left join recommendations r on r.query_id = q.id "
              "left join games g on g.id = r.game_id "
              "order by q.created_at desc, q.id desc, r.rank",
}


def _result_rows(query_id: UUID, recommendations: Sequence[Recommendation], shape: str) -> list:
    if shape == "hosted":
        # game_id is NOT NULL there: a title that matched no game has nothing
        # to point at, so it is left out rather than failing the whole query.
        return [
            (str(query_id), str(r.game_id), r.rank, r.reason)
            for r in recommendations if r.game_id
        ]
    return [
        (str(query_id), str(r.game_id) if r.game_id else None, r.rank, r.title, r.reason)
        for r in recommendations
    ]


@retry(**_RETRY)
async def save_query_history(
    *, query_id: UUID, user_id: UUID, query: str, recommendations: Sequence[Recommendation],
) -> None:
    """Save one recommend call: the query and its ranked results, in one transaction.

    Timestamps come from the database's now() defaults.
    """
    shape = await catalogue_shape()
    results = _result_rows(query_id, recommendations, shape)
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(_SAVE_QUERY_SQL[shape], (str(query_id), str(user_id), query))
            if results:
                await cur.executemany(_SAVE_RESULTS_SQL[shape], results)
        await conn.commit()


@retry(**_RETRY)
async def list_query_history(
    user_id: UUID, *, limit: int, before: tuple[datetime, UUID] | None = None,
    query_text: str | None = None, since: datetime | None = None, until: datetime | None = None,
) -> list[HistoryEntry]:
    """The user's `limit` newest queries, each with its results best first.

    `before` is a (created_at, query_id) position (TM11-85): only queries older
    than it come back, in the same order, so pages never overlap or skip.
    `query_text`, `since` and `until` narrow them (TM11-87): queries whose text
    contains `query_text` (any case), saved at or after `since` and before `until`.
    """
    shape = await catalogue_shape()
    before_at, before_id = (before[0], str(before[1])) if before else (None, None)
    # Contains, any case, with % and _ taken literally (game search's escaping).
    pattern = f"%{_like_pattern(query_text)}%" if query_text else None
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                _LIST_HISTORY_SQL[shape],
                (str(user_id), before_at, before_at, before_id,
                 pattern, pattern, since, since, until, until, limit),
            )
            rows = await cur.fetchall()

    entries: dict[UUID, HistoryEntry] = {}
    for query_id, text, created_at, rank, game_id, title, reason, steam_appid, made_at in rows:
        entry = entries.setdefault(
            _as_uuid(query_id), HistoryEntry(query_id=query_id, query=text, created_at=created_at)
        )
        if rank is not None:
            entry.recommendations.append(HistoryRecommendation(
                rank=rank, game_id=_as_uuid(game_id), title=title or "",
                reason=reason, steam_appid=steam_appid, generated_at=made_at,
            ))
    return list(entries.values())


# ─────────────────────────── feedback flow ───────────────────────────


class ThumbsUpUnsupported(ValueError):
    """A thumbs-up has no feedback_type, and the hosted schema stores only types."""


# TM11-83. One feedback per recommendation, enforced by each shape's unique key:
# (recommendation_id, user_id) hosted, (query_id, rank) local. The insert finds
# the recommendation through a query the user owns, so another user's query_id
# finds nothing. On a repeat it does nothing and the stored row is read back
# instead: the first submission wins.
_INSERT_FEEDBACK_SQL = {
    "hosted": "insert into public.recommendation_feedback "
              "(recommendation_id, user_id, feedback_type, comment) "
              "select r.recommendation_id, q.user_id, %(type)s::public.feedback_type, "
              "%(comment)s "
              "from public.recommendations r "
              "join public.queries q on q.query_id = r.query_id "
              "where r.query_id = %(query_id)s and r.rank = %(rank)s and q.user_id = %(user_id)s "
              "on conflict (recommendation_id, user_id) do nothing "
              "returning feedback_type::text, comment, created_at",
    "legacy": "insert into recommendation_feedback "
              "(query_id, game_id, title, rank, vote, feedback_type, comment) "
              "select r.query_id, r.game_id, r.title, r.rank, %(vote)s, %(type)s, %(comment)s "
              "from recommendations r join queries q on q.id = r.query_id "
              "where r.query_id = %(query_id)s and r.rank = %(rank)s and q.user_id = %(user_id)s "
              "on conflict (query_id, rank) do nothing "
              "returning feedback_type, comment, created_at",
}
_STORED_FEEDBACK_SQL = {
    "hosted": "select f.feedback_type::text, f.comment, f.created_at "
              "from public.recommendation_feedback f "
              "join public.recommendations r on r.recommendation_id = f.recommendation_id "
              "where r.query_id = %(query_id)s and r.rank = %(rank)s "
              "and f.user_id = %(user_id)s",
    "legacy": "select f.feedback_type, f.comment, f.created_at "
              "from recommendation_feedback f join queries q on q.id = f.query_id "
              "where f.query_id = %(query_id)s and f.rank = %(rank)s "
              "and q.user_id = %(user_id)s",
}


@retry(**_RETRY)
async def insert_feedback(user_id: UUID, req: FeedbackRequest) -> FeedbackResponse | None:
    """Store one feedback for a recommendation, or read back the one already there.

    Returns None when the user has no recommendation at that query and rank.
    Raises ThumbsUpUnsupported for a thumbs-up on the hosted schema.
    """
    shape = await catalogue_shape()
    if shape == "hosted" and req.feedback_type is None:
        raise ThumbsUpUnsupported("a thumbs-up has no feedback_type")
    params = {
        "query_id": str(req.query_id),
        "rank": req.rank,
        "user_id": str(user_id),
        "type": req.feedback_type.value if req.feedback_type else None,
        "vote": req.vote.value if req.vote else None,
        "comment": req.comment,
    }
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(_INSERT_FEEDBACK_SQL[shape], params)
            row = await cur.fetchone()
            duplicate = row is None
            if duplicate:
                await cur.execute(_STORED_FEEDBACK_SQL[shape], params)
                row = await cur.fetchone()
        await conn.commit()
    if row is None:
        return None
    feedback_type, comment, created_at = row
    return FeedbackResponse(
        query_id=req.query_id, rank=req.rank, feedback_type=feedback_type,
        comment=comment, created_at=created_at, duplicate=duplicate,
    )


# TM11-86. The user's latest reactions with the id, genres and tags of the game
# each was about, for the feedback profile. Only the user's own rows: hosted
# through f.user_id, local through the query they own. A reaction with no
# feedback_type (a legacy thumbs-up) or no game to point at is left out.
_FEEDBACK_SIGNALS_SQL = {
    "hosted": "select f.feedback_type::text, r.game_id, g.genres, g.tags "
              "from public.recommendation_feedback f "
              "join public.recommendations r on r.recommendation_id = f.recommendation_id "
              "join public.games g on g.game_id = r.game_id "
              "where f.user_id = %s "
              "order by f.created_at desc limit %s",
    "legacy": "select f.feedback_type, f.game_id, g.genres, g.tags "
              "from recommendation_feedback f "
              "join queries q on q.id = f.query_id "
              "join games g on g.id = f.game_id "
              "where q.user_id = %s and f.feedback_type is not null "
              "order by f.created_at desc limit %s",
}


# The profile only fine-tunes a recommend, which answers without it: one retry,
# not two, before giving up (PR #84 review).
_OPTIONAL_READ_RETRY = {**_RETRY, "stop": stop_after_attempt(2)}


@retry(**_OPTIONAL_READ_RETRY)
async def list_feedback_signals(
    user_id: UUID, *, limit: int,
) -> list[tuple[str, UUID | None, list, list]]:
    """The user's last `limit` reactions as (feedback_type, game_id, genres, tags), newest first."""
    shape = await catalogue_shape()
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(_FEEDBACK_SIGNALS_SQL[shape], (str(user_id), limit))
            rows = await cur.fetchall()
    return [
        (t, _as_uuid(game_id), list(genres or []), list(tags or []))
        for t, game_id, genres, tags in rows
    ]


# ─────────────────────────── library flow ───────────────────────────


@retry(**_RETRY)
async def count_owned_games(user_id: UUID) -> int:
    """How many owned_games rows the user already has (seed detection)."""
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select count(*) from owned_games where user_id = %s",
                (str(user_id),),
            )
            row = await cur.fetchone()
    return int(row[0]) if row else 0


@retry(**_RETRY)
async def list_owned_games(user_id: UUID) -> list[LibraryItem]:
    """Read the user's cross-platform library as LibraryItems."""
    # Most-played first: the library view leads with what the user actually
    # plays, not whatever sorts alphabetically.
    if await catalogue_shape() == "hosted":
        # Hosted owned_games holds only ids: the title and appid come from
        # games, the platform (STEAM/XBOX/EPIC) from the linked account.
        sql = (
            "select og.game_id, g.title, g.steam_appid, lower(pa.platform::text), "
            "og.playtime_minutes "
            "from owned_games og "
            "join games g on g.game_id = og.game_id "
            "join platform_accounts pa on pa.platform_account_id = og.platform_account_id "
            "where og.user_id = %s "
            "order by og.playtime_minutes desc, g.title nulls last"
        )
    else:
        sql = (
            "select game_id, title, steam_appid, platform, playtime_minutes "
            "from owned_games where user_id = %s "
            "order by playtime_minutes desc, title nulls last"
        )
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, (str(user_id),))
            rows = await cur.fetchall()
    return [
        LibraryItem(
            game_id=_as_uuid(r[0]),
            title=r[1] or "",
            steam_appid=r[2],
            platform=r[3] or "steam",
            playtime_minutes=r[4] or 0,
        )
        for r in rows
    ]


@retry(**_RETRY)
async def remove_platform_games(user_id: UUID, platform: str) -> int:
    """Delete every owned_games row the user has on one platform (TM11-61).

    Imported, CSV and hand-added rows all go. On the hosted shape they hang off
    the platform_accounts row and its delete cascades to them; this does the
    same for the legacy shape, where rows only carry a `platform`. Copies on
    other platforms are untouched, so a game owned twice stays in the library.
    Returns how many rows were deleted. Safe to retry: a second run deletes 0.
    """
    if await catalogue_shape() == "hosted":
        sql = (
            "delete from owned_games og using platform_accounts pa "
            "where og.platform_account_id = pa.platform_account_id "
            "and pa.user_id = %s and pa.platform::text = upper(%s)"
        )
    else:
        sql = "delete from owned_games where user_id = %s and platform = %s"
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, (str(user_id), platform))
            removed = cur.rowcount
        await conn.commit()
    return max(removed, 0)


@retry(**_RETRY)
async def upsert_owned_games(
    user_id: UUID, rows: Sequence[Mapping[str, Any]], platform: str = "steam"
) -> int:
    """Upsert owned_games rows for the user. Idempotent on (user, platform, appid).

    Each row may carry a `game_id` from title matching; rows without one keep a
    NULL game_id (and stay in the unmatched review queue).
    """
    if not rows:
        return 0
    params = [
        (
            str(user_id),
            platform,
            row.get("steam_appid"),
            row.get("title"),
            # TM11-46: Steam reports playtime_forever in minutes. Absent on a
            # non-Steam import, so default rather than write NULL into a NOT NULL
            # column. See 20261006120000_owned_games_playtime.sql.
            int(row.get("playtime_minutes") or 0),
            str(row["game_id"]) if row.get("game_id") else None,
        )
        for row in rows
    ]
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(
                "insert into owned_games "
                "(user_id, platform, steam_appid, title, playtime_minutes, game_id) "
                "values (%s, %s, %s, %s, %s, %s) "
                "on conflict (user_id, platform, steam_appid) do update set "
                "title = excluded.title, game_id = excluded.game_id, "
                # A re-sync should move playtime forward, never backward: Steam
                # is the source of truth and playtime only grows. Taking the max
                # also means a partial/failed sync cannot zero out real hours.
                "playtime_minutes = greatest("
                "    owned_games.playtime_minutes, excluded.playtime_minutes)",
                params,
            )
        await conn.commit()
    return len(params)


# ─────────────────────── library import (TM11-49) ───────────────────────

# Rows per savepoint. Progress is reported after each chunk, so this is also the
# UI's update granularity: a 500-title library moves in 10 visible steps.
IMPORT_CHUNK = 50

# Same playtime rule as upsert_owned_games: a re-sync only moves it forward.
_OWNED_UPSERT = (
    "insert into owned_games "
    "(user_id, platform, steam_appid, title, playtime_minutes, game_id) "
    "values (%s, %s, %s, %s, %s, %s) "
    "on conflict (user_id, platform, steam_appid) do update set "
    "title = excluded.title, game_id = excluded.game_id, "
    "playtime_minutes = greatest("
    "    owned_games.playtime_minutes, excluded.playtime_minutes)"
)

# A bad title (out-of-range id, bad text, constraint) — isolate it and carry on.
# Connection-level errors (OperationalError / InterfaceError) are NOT in here:
# they abort the run, and the outer transaction rolls everything back.
_ROW_ERRORS = (psycopg.DataError, psycopg.IntegrityError, psycopg.ProgrammingError)

ImportProgress = Callable[[int, int, list[tuple[Mapping[str, Any], str]]], None]


def _row_error_reason(exc: Exception) -> str:
    diag = getattr(exc, "diag", None)
    msg = getattr(diag, "message_primary", None) or next(iter(str(exc).splitlines()), "")
    return f"{type(exc).__name__}: {msg}" if msg else type(exc).__name__


async def import_owned_games(
    user_id: UUID,
    rows: Sequence[Mapping[str, Any]],
    platform: str = "steam",
    *,
    chunk_size: int = IMPORT_CHUNK,
    on_progress: ImportProgress | None = None,
    conn_factory: Callable[[], Any] | None = None,
) -> tuple[int, list[tuple[Mapping[str, Any], str]]]:
    """Import a whole library in ONE transaction, isolating per-title failures.

    - Each chunk runs in a savepoint. If it fails, the chunk is replayed row by
      row (each in its own savepoint) so only the offending titles are dropped.
    - Nothing commits until every chunk is done. Any other error (connection
      lost, server gone) propagates out of the outer block, which rolls back:
      a failed run leaves the user's previous library exactly as it was.

    Returns (synced, failures) where failures is [(row, reason)]. Not wrapped
    in @retry: a retry would replay progress callbacks the UI already showed.
    """
    factory = conn_factory or connection
    synced = 0
    failures: list[tuple[Mapping[str, Any], str]] = []

    def params(row: Mapping[str, Any]) -> tuple:
        return (
            str(user_id),
            platform,
            row.get("steam_appid"),
            row.get("title"),
            int(row.get("playtime_minutes") or 0),  # absent on the seed fallback
            # from title matching; NULL when the title is in the review queue
            str(row["game_id"]) if row.get("game_id") else None,
        )

    async with factory() as conn:
        async with conn.transaction():
            for start in range(0, len(rows), chunk_size):
                chunk = rows[start : start + chunk_size]
                try:
                    async with conn.transaction():
                        async with conn.cursor() as cur:
                            await cur.executemany(_OWNED_UPSERT, [params(r) for r in chunk])
                    synced += len(chunk)
                except _ROW_ERRORS:
                    for row in chunk:
                        try:
                            async with conn.transaction():
                                async with conn.cursor() as cur:
                                    await cur.execute(_OWNED_UPSERT, params(row))
                            synced += 1
                        except _ROW_ERRORS as exc:
                            reason = _row_error_reason(exc)
                            log.warning("owned_games import: skip appid=%s: %s",
                                        row.get("steam_appid"), reason)
                            failures.append((row, reason))
                if on_progress is not None:
                    on_progress(start + len(chunk), synced, failures)
    return synced, failures


# ─────────────────────────── title matching ───────────────────────────


async def _catalogue_match_keys() -> list[dict[str, Any]]:
    """Every games row's id, title and steam_appid, on either shape.

    The key is `game_id` on the hosted schema and `id` on the legacy local and CI
    schema (supabase/migrations/0001_init.sql). Selecting `game_id` on the legacy
    shape failed with `column "game_id" does not exist`, so Steam sync, CSV and
    Xbox import all broke locally (TM11-96 B7, found in the #86 review).
    """
    id_column = "game_id" if await catalogue_shape() == "hosted" else "id"
    async with connection() as conn:
        async with conn.cursor() as cur:
            # id_column is one of two literals above, never user input.
            await cur.execute(f"select {id_column}, title, steam_appid from public.games")
            rows = await cur.fetchall()
    return [{"game_id": r[0], "title": r[1], "steam_appid": r[2]} for r in rows]


@retry(**_RETRY)
async def list_catalogue_games() -> list[dict[str, Any]]:
    """Every games row's match keys for an import: game_id, title, steam_appid."""
    return await _catalogue_match_keys()


async def list_catalogue_titles() -> list[dict[str, Any]]:
    """Every catalogue game's id and title, on either shape (TM11-62).

    QueryParser matches reference titles against these. Not retried: a
    recommend shouldn't wait on retries for a lookup it can do without.
    """
    return await _catalogue_match_keys()


@retry(**_RETRY)
async def record_library_import(
    user_id: UUID,
    platform: str,
    source: str,
    report: MatchReport,
) -> UUID:
    """Write one library_imports row (counts + match rate) and upsert the
    unmatched titles into the review queue. Returns the new import_id.

    One transaction: the run row and its unmatched titles land together.
    """
    counts = report.counts_by_method()
    platform_enum = platform.upper()
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "insert into public.library_imports "
                "(user_id, platform, source, total_titles, matched_appid, matched_exact, "
                " matched_normalised, matched_edition, unmatched, match_rate) "
                "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) returning import_id",
                (
                    str(user_id), platform_enum, source, report.total,
                    counts["appid"], counts["exact"], counts["normalised"],
                    counts["edition"], len(report.unmatched), report.match_rate,
                ),
            )
            row = await cur.fetchone()
            import_id = _as_uuid(row[0]) if row else None
            if import_id is None:  # pragma: no cover - RETURNING always yields a row
                raise RuntimeError("record_library_import did not return an id")

            if report.unmatched:
                # Re-seen titles refresh their pointers; a reviewer's
                # resolved/ignored status is left alone.
                await cur.executemany(
                    "insert into public.unmatched_import_titles "
                    "(user_id, platform, source_title, external_id, normalised_title, "
                    " reason, candidate_game_ids, first_import_id, last_import_id) "
                    "values (%s, %s, %s, %s, %s, %s, %s::uuid[], %s, %s) "
                    "on conflict (user_id, platform, source_title) do update set "
                    "external_id = excluded.external_id, "
                    "normalised_title = excluded.normalised_title, "
                    "reason = excluded.reason, "
                    "candidate_game_ids = excluded.candidate_game_ids, "
                    "last_import_id = excluded.last_import_id, "
                    "last_seen_at = now()",
                    [
                        (
                            str(user_id), platform_enum, u.imported.title,
                            str(u.imported.steam_appid)
                            if u.imported.steam_appid is not None else None,
                            u.normalised_title, u.reason,
                            [str(g) for g in u.candidate_game_ids],
                            str(import_id), str(import_id),
                        )
                        for u in report.unmatched
                    ],
                )
        await conn.commit()
    return import_id


# ─────────────────────── CSV library import (TM11-55) ───────────────────────


@retry(**_RETRY)
async def list_owned_game_ids(user_id: UUID, platform: str) -> set[UUID]:
    """game_ids the user already owns on `platform`, for duplicate checks."""
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select game_id from owned_games "
                "where user_id = %s and platform = %s and game_id is not null",
                (str(user_id), platform),
            )
            rows = await cur.fetchall()
    return {game_id for game_id in (_as_uuid(r[0]) for r in rows) if game_id is not None}


@retry(**_RETRY)
async def add_owned_games(
    user_id: UUID, platform: str, games: Sequence[tuple[UUID, str]]
) -> int:
    """Add (game_id, title) pairs the user imported by hand. Returns how many were new.

    A game already in the library is skipped, never overwritten: `on conflict
    do nothing` relies on owned_games_user_platform_manual_game_key, so two
    uploads racing each other still can't add the same game twice. One
    statement, so the whole batch lands or none of it does. Safe to retry.
    """
    if not games:
        return 0
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "insert into owned_games (user_id, platform, game_id, title) "
                "select %s, %s, g.game_id, g.title "
                "from unnest(%s::uuid[], %s::text[]) as g(game_id, title) "
                "on conflict do nothing "
                "returning game_id",
                (
                    str(user_id),
                    platform,
                    [str(game_id) for game_id, _ in games],
                    [title for _, title in games],
                ),
            )
            added = await cur.fetchall()
        await conn.commit()
    return len(added)


# ─────────────────── manual title entry (TM11-54) ───────────────────

# "!" rather than a backslash, so the escape survives Python and SQL quoting
# without doubling.
_LIKE_ESCAPE = "!"


def _like_pattern(text: str) -> str:
    """Escape LIKE wildcards so a user typing "100%" searches for it literally."""
    for ch in (_LIKE_ESCAPE, "%", "_"):
        text = text.replace(ch, _LIKE_ESCAPE + ch)
    return text


@retry(**_RETRY)
async def search_catalogue_games(query: str, limit: int) -> list[dict[str, Any]]:
    """Games whose title contains `query`, for the add-a-game autocomplete.

    Titles that start with the query come first, then shorter titles, so
    "hades" offers "Hades" before "Hades II" and both before "Shades of Doom".
    """
    pattern = _like_pattern(query)
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select game_id, title, steam_appid from public.games "
                "where title ilike %s escape '!' "
                "order by (title ilike %s escape '!') desc, length(title), title "
                "limit %s",
                (f"%{pattern}%", f"{pattern}%", limit),
            )
            rows = await cur.fetchall()
    return [{"game_id": r[0], "title": r[1], "steam_appid": r[2]} for r in rows]


@retry(**_RETRY)
async def get_catalogue_game(game_id: UUID) -> dict[str, Any] | None:
    """One games row's game_id, title and steam_appid, or None."""
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select game_id, title, steam_appid from public.games where game_id = %s",
                (str(game_id),),
            )
            row = await cur.fetchone()
    if row is None:
        return None
    return {"game_id": row[0], "title": row[1], "steam_appid": row[2]}


# One game for the detail panel (TM11-78, REQ009), shaped as docs/API.md's
# GET /api/games/{game_id} contract. Hosted scores are 0-100 smallints; the
# local slice has one 0-1 review score, a single developer, and no platforms,
# critic score, header image or purchase links.
_GAME_DETAIL_SQL = {
    "hosted": (
        "select game_id, title, description, genres, tags, release_date, developers, "
        "publishers, header_image_url, review_score, critic_score, steam_appid, "
        "available_platforms::text[], purchase_links "
        "from public.games where game_id = %s"
    ),
    "legacy": (
        "select id, title, description, genres, tags, release_date, "
        "case when developer is null then '{}'::text[] else array[developer] end, "
        "'{}'::text[], null::text, review_score, null::smallint, steam_appid, "
        "'{}'::text[], '{}'::jsonb "
        "from games where id = %s"
    ),
}


def _text_list(value: Any) -> list[str]:
    """A text[] as clean strings. An enum array can arrive as "{STEAM,XBOX}"."""
    if not value:
        return []
    if isinstance(value, str):
        value = value.strip("{}").split(",")
    return [s for s in (str(v).strip().strip('"') for v in value) if s]


def _fraction(value: Any, *, stored_out_of_100: bool) -> float | None:
    """A score as 0-1, the scale every score in this API uses, or None."""
    if value is None:
        return None
    score = float(value) / 100 if stored_out_of_100 else float(value)
    return min(1.0, max(0.0, score))


def _purchase_links(value: Any) -> dict[str, str]:
    """purchase_links keyed by lowercase platform, keeping only http(s) links."""
    if not isinstance(value, Mapping):
        return {}
    return {
        str(platform).lower(): link
        for platform, link in value.items()
        if isinstance(link, str) and link.startswith(("https://", "http://"))
    }


@retry(**_RETRY)
async def get_game_detail(game_id: UUID) -> GameDetail | None:
    """Everything the detail panel shows about one game, or None if it isn't in the catalogue.

    `owned_on` is left empty here; the router fills it from DeduplicationService.
    """
    shape = await catalogue_shape()
    hosted = shape == "hosted"
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(_GAME_DETAIL_SQL[shape], (str(game_id),))
            row = await cur.fetchone()
    if row is None:
        return None
    (gid, title, description, genres, tags, release_date, developers, publishers,
     header_image_url, review_score, critic_score, steam_appid, platforms,
     purchase_links) = row
    return GameDetail(
        game_id=_as_uuid(gid) or game_id,
        title=title or "",
        description=(description or "").strip() or None,
        genres=_text_list(genres),
        tags=_text_list(tags),
        release_date=release_date,
        developers=_text_list(developers),
        publishers=_text_list(publishers),
        header_image_url=header_image_url or None,
        review_score=_fraction(review_score, stored_out_of_100=hosted),
        critic_score=_fraction(critic_score, stored_out_of_100=True),
        steam_appid=steam_appid,
        available_platforms=[p.lower() for p in _text_list(platforms)],
        purchase_links=_purchase_links(purchase_links),
    )


@retry(**_RETRY)
async def add_manual_game(user_id: UUID, platform: str, game_id: UUID, title: str) -> bool:
    """Add one hand-picked game with import_method MANUAL. False if already owned.

    Legacy: `on conflict do nothing` relies on owned_games_user_platform_manual_game_key
    (TM11-55), so two adds racing each other still store one row.

    Hosted: owned_games has no platform, title or import_method. Each row hangs off the
    user's platform_accounts row for that platform, so one statement reuses that row (a
    linked Xbox account, say) or makes one marked MANUAL, then adds the game against it.
    owned_games_account_game_key skips a repeat. Safe to retry on either shape.
    """
    if await catalogue_shape() == "hosted":
        sql = (
            "with account as ("
            "insert into public.platform_accounts "
            "(user_id, platform, platform_user_id, import_method) "
            "values (%s, %s, %s, 'MANUAL') "
            # A no-op update, so RETURNING gives the existing row's id too.
            "on conflict (user_id, platform) do update set user_id = excluded.user_id "
            "returning platform_account_id) "
            "insert into public.owned_games (user_id, platform_account_id, game_id) "
            "select %s, platform_account_id, %s from account "
            "on conflict (platform_account_id, game_id) do nothing "
            "returning game_id"
        )
        # platform_user_id must be unique per platform, so the made-up one names the user.
        params: tuple = (str(user_id), platform.upper(), f"manual-{user_id}",
                         str(user_id), str(game_id))
    else:
        sql = (
            "insert into owned_games (user_id, platform, game_id, title, import_method) "
            "values (%s, %s, %s, %s, 'MANUAL') "
            "on conflict do nothing "
            "returning game_id"
        )
        params = (str(user_id), platform, str(game_id), title)
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params)
            added = await cur.fetchone()
        await conn.commit()
    return added is not None


# ─────────────────── Xbox library import (TM11-56) ───────────────────


@retry(**_RETRY)
async def list_platform_owned_rows(user_id: UUID, platform: str) -> list[dict[str, Any]]:
    """The user's owned_games rows on `platform`: id, game_id and external_id."""
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select id, game_id, external_id from owned_games "
                "where user_id = %s and platform = %s",
                (str(user_id), platform),
            )
            rows = await cur.fetchall()
    return [
        {"id": _as_uuid(r[0]), "game_id": _as_uuid(r[1]), "external_id": r[2]} for r in rows
    ]


@retry(**_RETRY)
async def apply_xbox_import(
    user_id: UUID,
    inserts: Sequence[tuple[str, str, UUID | None]],
    updates: Sequence[tuple[UUID, str, UUID | None]],
) -> None:
    """Write one Xbox import in one transaction: all of it lands or none of it does.

    inserts  (external_id, title, game_id) for titles not seen before
    updates  (owned_games.id, title, game_id) for rows from an earlier import

    The insert upserts on owned_games_user_platform_external_id_key, so two
    imports racing each other still store one row per title. Safe to retry.
    """
    uid = str(user_id)
    async with connection() as conn:
        async with conn.transaction():
            async with conn.cursor() as cur:
                if inserts:
                    await cur.executemany(
                        "insert into owned_games "
                        "(user_id, platform, external_id, title, game_id) "
                        "values (%s, 'xbox', %s, %s, %s) "
                        "on conflict (user_id, platform, external_id) "
                        "where external_id is not null do update set "
                        "title = excluded.title, game_id = excluded.game_id",
                        [
                            (uid, external_id, title, str(game_id) if game_id else None)
                            for external_id, title, game_id in inserts
                        ],
                    )
                if updates:
                    await cur.executemany(
                        "update owned_games set title = %s, game_id = %s "
                        "where id = %s and user_id = %s",
                        [
                            (title, str(game_id) if game_id else None, str(row_id), uid)
                            for row_id, title, game_id in updates
                        ],
                    )


# ─────────────────── game embeddings (TM11-39) ───────────────────


@retry(**_RETRY)
async def list_games_with_document_hash(model: str) -> list[dict[str, Any]]:
    """Every catalogue game, with the hash and template of its last `model` vector.

    `document_hash` and `template_version` are None for a game with no vector
    from `model` yet. The pipeline compares them to a fresh hash and the
    current template to skip unchanged games (TM11-41, TM11-38).
    Ordered by game_id, so reruns walk the catalogue in the same order.
    """
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select g.game_id, g.title, g.description, g.genres, g.tags, "
                "e.document_hash, e.template_version "
                "from public.games g "
                "left join public.game_embeddings e "
                "  on e.game_id = g.game_id and e.model = %s "
                "order by g.game_id",
                (model,),
            )
            rows = await cur.fetchall()
    return [
        {"game_id": r[0], "title": r[1], "description": r[2], "genres": r[3], "tags": r[4],
         "document_hash": r[5], "template_version": r[6]}
        for r in rows
    ]


@retry(**_RETRY)
async def upsert_game_embeddings(rows: Sequence[GameEmbedding]) -> None:
    """Store a batch of vectors in one transaction. Re-embedding replaces the row.

    The primary key (game_id, model) keeps one row per game per model.
    """
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(
                "insert into public.game_embeddings "
                "(game_id, model, dimensions, embedding, document_hash, token_count, "
                "template_version) "
                "values (%s, %s, %s, %s, %s, %s, %s) "
                "on conflict (game_id, model) do update set "
                "dimensions = excluded.dimensions, "
                "embedding = excluded.embedding, "
                "document_hash = excluded.document_hash, "
                "token_count = excluded.token_count, "
                "template_version = excluded.template_version, "
                "embedded_at = now()",
                [
                    (
                        str(row.game_id), row.model, row.dimensions, row.embedding,
                        row.document_hash, row.token_count, row.template_version,
                    )
                    for row in rows
                ],
            )
        await conn.commit()


@retry(**_RETRY)
async def count_game_embeddings(model: str) -> tuple[int, int]:
    """(games in the catalogue, games with a vector from `model`)."""
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "select (select count(*) from public.games), "
                "(select count(*) from public.game_embeddings where model = %s)",
                (model,),
            )
            catalogue_count, embedded_count = await cur.fetchone()
    return catalogue_count, embedded_count
