"""The import catalogue lookup reads games on both database shapes (TM11-96 B7).

Steam sync, CSV and Xbox import match titles against list_catalogue_games(). It
selected `game_id`, which only the hosted schema has: the legacy local and CI
schema keys games on `id`, so every import there failed with `column "game_id"
does not exist`. The critical-path E2E hid it by reusing the seeded library
(#86 review). These pin the column each shape selects.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from uuid import uuid4

import pytest

from api.db import repositories

pytestmark = pytest.mark.asyncio


class _FakeCursor:
    def __init__(self, rows: list[tuple]) -> None:
        self._rows = rows
        self.executed: list[str] = []

    async def execute(self, sql, params=None):
        self.executed.append(sql)

    async def fetchall(self):
        return self._rows

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


@pytest.fixture
def fake_db(monkeypatch):
    def install(shape: str, rows: list[tuple]) -> _FakeCursor:
        cursor = _FakeCursor(rows)

        class _Conn:
            def cursor(self):
                return cursor

        @asynccontextmanager
        async def connection():
            yield _Conn()

        async def catalogue_shape():
            return shape

        monkeypatch.setattr(repositories, "connection", connection)
        monkeypatch.setattr(repositories, "catalogue_shape", catalogue_shape)
        return cursor

    return install


@pytest.mark.parametrize("lookup", ["list_catalogue_games", "list_catalogue_titles"])
async def test_legacy_shape_selects_games_id(fake_db, lookup):
    game = uuid4()
    cursor = fake_db("legacy", [(game, "Stardew Valley", 413150)])

    rows = await getattr(repositories, lookup)()

    assert cursor.executed == ["select id, title, steam_appid from public.games"]
    # Callers read game_id whatever the shape calls the column.
    assert rows == [{"game_id": game, "title": "Stardew Valley", "steam_appid": 413150}]


@pytest.mark.parametrize("lookup", ["list_catalogue_games", "list_catalogue_titles"])
async def test_hosted_shape_selects_game_id(fake_db, lookup):
    game = uuid4()
    cursor = fake_db("hosted", [(game, "Hades", None)])

    rows = await getattr(repositories, lookup)()

    assert cursor.executed == ["select game_id, title, steam_appid from public.games"]
    assert rows == [{"game_id": game, "title": "Hades", "steam_appid": None}]
