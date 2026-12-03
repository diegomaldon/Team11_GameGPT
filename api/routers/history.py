"""GET /api/history: the user's past queries and what they returned (TM11-64, REQ037).

HTTP only: the repository reads and groups the rows. Newest first, each query
with its ranked results, titles read from the catalogue by game id.

Paged by cursor (TM11-85). A page is `limit` queries (20 by default, at most
50). When older queries exist, the response's `next_cursor` is passed back as
`cursor` for the next page; it is null on the last one. Pages follow
(created_at desc, query_id desc), so a search made while paging never shifts or
repeats an entry (see api/services/history_cursor.py).

  422  limit outside 1..50
  422  invalid_cursor  a cursor this API didn't issue
  503  db_unavailable  the read failed, logged with the cause
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, status

from api.config import get_settings
from api.db import repositories
from api.models import HistoryResponse
from api.models.schemas import HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT
from api.services.history_cursor import InvalidCursor, decode_cursor, encode_cursor

router = APIRouter(tags=["history"])
log = logging.getLogger("gamegpt.history")

HISTORY_FAILED_MESSAGE = "Could not load your history right now."
INVALID_CURSOR_MESSAGE = "That page link is no longer valid. Reload your history."


async def history_page(user_id: UUID, *, limit: int, cursor: str | None) -> HistoryResponse:
    """One page of `user_id`'s queries (TM11-85). Raises InvalidCursor for a cursor not issued here.

    Kept apart from the route so it can be paged as any user, e.g. a test's own.
    """
    after = decode_cursor(cursor) if cursor else None
    # One more than the page, to know whether an older page exists.
    entries = await repositories.list_query_history(
        user_id, limit=limit + 1,
        before=(after.created_at, after.query_id) if after else None,
    )
    page, more = entries[:limit], len(entries) > limit
    last = page[-1] if page else None
    next_cursor = encode_cursor(last.created_at, last.query_id) if more and last else None
    return HistoryResponse(items=page, next_cursor=next_cursor)


@router.get("/history", response_model=HistoryResponse)
async def history(
    cursor: str | None = Query(
        None, description="The `next_cursor` from the previous page. Omit for the first page.",
    ),
    limit: int = Query(HISTORY_DEFAULT_LIMIT, ge=1, le=HISTORY_MAX_LIMIT,
                       description="How many past queries to return, newest first."),
) -> HistoryResponse:
    """The dev user's last `limit` queries with their ranked results."""
    user_id = UUID(get_settings().dev_user_id)
    try:
        page = await history_page(user_id, limit=limit, cursor=cursor)
    except InvalidCursor as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"error": "invalid_cursor", "message": INVALID_CURSOR_MESSAGE},
        ) from exc
    except Exception as exc:
        log.exception("history read failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "db_unavailable", "message": HISTORY_FAILED_MESSAGE},
        ) from exc
    return page
