"""GET /api/games/{game_id}: one game for the detail panel (TM11-78, REQ009).

HTTP only, shaped as the contract in docs/API.md. The repository reads the
games row on either database shape, and DeduplicationService (TM11-58) says
which platforms the user owns it on. The panel opens from a recommendation
card, the library and past searches; each of those only knows the game's id,
title and art, so this fills in the rest.

  404  game_not_found      no catalogue game has this id
  422  the id isn't a uuid
  503  game_detail_failed  the game itself couldn't be read, logged with the cause

Registered after library_manual's GET /api/games/search (api/main.py), so
"search" is never read as a game id.

TM11-79 (REQ009, View Game Details rainy-day scenario):
- Both reads retry a transient database error (TRANSIENT_RETRY: 3 attempts)
  before giving up, so a dropped connection doesn't reach the panel as an error.
- Ownership is a detail, not the game: if it still can't be read, the game
  comes back with `owned_on` empty and `game_detail.ownership_unavailable` is
  logged, instead of the whole panel failing with a 503.
- Ownership is checked with the game's steam_appid as well as its id, the same
  keys recommend's dedup matches on, so the two agree on the local schema.
- POST /api/games/{game_id}/views records that the panel was opened, as one
  `game.viewed` log line with the viewer and game id. The GET can't be the
  signal: Discover prefetches every result's details, so most GETs aren't views.
"""

from __future__ import annotations

import logging
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from tenacity import retry

from api.auth import current_user_id
from api.db import repositories
from api.models import GameCandidate, GameDetail
from api.services.deduplication import DeduplicationService

router = APIRouter(tags=["games"])
log = logging.getLogger("gamegpt.games")

GAME_NOT_FOUND_MESSAGE = "We couldn't find that game in the catalogue."
GAME_DETAIL_FAILED_MESSAGE = "Could not load this game's details right now."


@retry(**repositories.TRANSIENT_RETRY)
async def _owned_platforms(user_id: UUID, detail: GameDetail) -> tuple[str, ...]:
    owned = await DeduplicationService().owned_platforms(
        user_id,
        [GameCandidate(game_id=detail.game_id, title=detail.title,
                       steam_appid=detail.steam_appid)],
    )
    return owned.get(detail.game_id, ())


@router.get(
    "/games/{game_id}",
    response_model=GameDetail,
    responses={404: {"description": "No catalogue game with this id."},
               503: {"description": "The catalogue couldn't be read."}},
)
async def get_game(game_id: UUID, user_id: UUID = Depends(current_user_id)) -> GameDetail:
    """Description, genres, tags, platforms, scores and ownership for one catalogue game."""
    try:
        detail = await repositories.get_game_detail(game_id)
    except Exception as exc:
        log.exception("game detail read failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "game_detail_failed", "message": GAME_DETAIL_FAILED_MESSAGE},
        ) from exc
    if detail is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error": "game_not_found", "message": GAME_NOT_FOUND_MESSAGE},
        )
    try:
        detail.owned_on = list(await _owned_platforms(user_id, detail))
    except Exception as exc:
        # The game itself is known; only "in your library" is missing.
        log.warning(
            "game_detail.ownership_unavailable",
            extra={"game_id": str(detail.game_id), "error_type": type(exc).__name__},
        )
        detail.owned_on = []
    return detail


class GameViewRequest(BaseModel):
    """Body of POST /api/games/{game_id}/views (TM11-79)."""

    source: Optional[Literal["recommendation", "library", "history"]] = Field(
        default=None,
        description="Where the panel was opened from, for later tuning.",
    )


@router.post("/games/{game_id}/views", status_code=status.HTTP_204_NO_CONTENT)
async def record_game_view(
    game_id: UUID,
    body: GameViewRequest | None = None,
    user_id: UUID = Depends(current_user_id),
) -> Response:
    """Log that the user opened a game's detail panel. Never fails the panel.

    `viewer_id` is the verified user who opened it. The log filter also stamps
    the same id as `user_id`.
    """
    log.info(
        "game.viewed",
        extra={
            "game_id": str(game_id),
            "viewer_id": str(user_id),
            "source": body.source if body else None,
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
