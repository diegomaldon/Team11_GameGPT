"""History pagination and filters against a real Postgres.

TM11-85 AC-03 (100+ seeded entries) and TM11-87's text and date filters.

Seeds 120 queries for a user of its own, with some saved in the same microsecond
so query_id has to break the tie, then pages through them with the same function
the route uses. Runs on the local schema only (CI's db-seeded job, or a database
built with scripts/seed_demo.py) and deletes its user afterwards; skips when
DATABASE_URL is unset, unreachable or the hosted schema.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import psycopg
import pytest

from api.db import connection, has_db
from api.db.schema import catalogue_shape
from api.routers.history import history_page

SEEDED = 120
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


async def _execute(sql: str, params) -> None:
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params)
        await conn.commit()


async def _executemany(sql: str, rows) -> None:
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(sql, rows)
        await conn.commit()


@pytest.fixture(scope="module")
def seeded_user():
    """A user with 120 queries: every 4th shares the previous one's timestamp."""
    if not has_db():
        pytest.skip("no DATABASE_URL configured")
    try:
        shape = asyncio.run(catalogue_shape())
    except psycopg.Error as exc:
        pytest.skip(f"DB not usable: {type(exc).__name__}")
    if shape != "legacy":
        pytest.skip("writes rows, so it only runs on the local schema")

    user_id = uuid4()
    asyncio.run(_execute(
        "insert into users (id, email) values (%s, %s)",
        (str(user_id), f"tm11-85-{user_id}@example.com"),
    ))
    rows = []
    for i in range(SEEDED):
        step = i - 1 if i and i % 4 == 0 else i
        rows.append((str(uuid4()), str(user_id), f"tm11-85 search {i}", T0 - timedelta(minutes=step)))
    asyncio.run(_executemany(
        "insert into queries (id, user_id, text, created_at) values (%s, %s, %s, %s)", rows,
    ))
    expected = [
        UUID(qid) for qid, _, _, at in sorted(rows, key=lambda r: (r[3], UUID(r[0])), reverse=True)
    ]
    yield user_id, expected, rows
    asyncio.run(_execute("delete from users where id = %s", (str(user_id),)))  # cascades


def walk(user_id: UUID, limit: int) -> tuple[list[UUID], int]:
    ids: list[UUID] = []
    cursor, pages = None, 0
    while True:
        page = asyncio.run(history_page(user_id, limit=limit, cursor=cursor))
        ids += [e.query_id for e in page.items]
        pages += 1
        cursor = page.next_cursor
        if cursor is None:
            return ids, pages


@pytest.mark.parametrize("limit", [20, 50, 7])
def test_120_seeded_queries_page_through_in_order_with_no_gaps_or_repeats(seeded_user, limit):
    user_id, expected, _ = seeded_user

    ids, pages = walk(user_id, limit)

    assert len(ids) == SEEDED
    assert ids == expected
    assert pages == -(-SEEDED // limit)


def test_a_query_saved_mid_paging_does_not_shift_the_next_page(seeded_user):
    user_id, expected, _ = seeded_user
    first = asyncio.run(history_page(user_id, limit=20, cursor=None))
    newest = str(uuid4())
    asyncio.run(_execute(
        "insert into queries (id, user_id, text, created_at) values (%s, %s, %s, %s)",
        (newest, str(user_id), "tm11-85 new mid-paging", T0 + timedelta(hours=1)),
    ))
    try:
        second = asyncio.run(history_page(user_id, limit=20, cursor=first.next_cursor))
        assert [e.query_id for e in second.items] == expected[20:40]
    finally:
        asyncio.run(_execute("delete from queries where id = %s", (newest,)))


def walk_filtered(user_id: UUID, limit: int, **filters) -> list[UUID]:
    ids: list[UUID] = []
    cursor = None
    while True:
        page = asyncio.run(history_page(user_id, limit=limit, cursor=cursor, **filters))
        ids += [e.query_id for e in page.items]
        cursor = page.next_cursor
        if cursor is None:
            return ids


def test_text_filter_pages_through_every_match_in_order(seeded_user):
    # TM11-87: "search 1" matches 1, 10-19 and 100-119 (31 queries), across two pages of 20.
    user_id, expected, rows = seeded_user
    texts = {UUID(qid): text for qid, _, text, _ in rows}
    want = [qid for qid in expected if "search 1" in texts[qid]]
    assert len(want) == 31

    assert walk_filtered(user_id, 20, q="SEARCH 1") == want


def test_text_filter_takes_like_wildcards_literally(seeded_user):
    user_id, _, _ = seeded_user
    page = asyncio.run(history_page(user_id, limit=50, cursor=None, q="search %"))
    assert page.items == []  # no saved query contains a literal "%"


def test_date_range_is_from_inclusive_to_exclusive(seeded_user):
    user_id, expected, rows = seeded_user
    times = {UUID(qid): at for qid, _, _, at in rows}
    since, until = T0 - timedelta(minutes=30), T0 - timedelta(minutes=10)
    want = [qid for qid in expected if since <= times[qid] < until]

    assert walk_filtered(user_id, 7, since=since, until=until) == want
