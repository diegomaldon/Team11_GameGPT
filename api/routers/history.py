"""GET /api/history: the user's past queries and what they returned (TM11-64, REQ037).

HTTP only: the repository reads and groups the rows. Newest first, each query
with its ranked results, titles read from the catalogue by game id.

Paged by cursor (TM11-85). A page is `limit` queries (20 by default, at most
50). When older queries exist, the response's `next_cursor` is passed back as
`cursor` for the next page; it is null on the last one. Pages follow
(created_at desc, query_id desc), so a search made while paging never shifts or
repeats an entry (see api/services/history_cursor.py).

Filters (TM11-87): `q` keeps queries whose text contains it (any case), and
`from` / `to` keep those saved in [from, to). Send the same filters with every
page's cursor; changing them starts again from the first page.

  422  limit outside 1..50, or `q` over 200 characters or holding a NUL
  422  invalid_cursor  a cursor this API didn't issue
  422  invalid_range   `from` isn't before `to`
  503  db_unavailable  the read failed, logged with the cause
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from api.auth import current_user_id
from api.db import repositories
from api.models import HistoryResponse
from api.models.schemas import HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT
from api.services.history_cursor import InvalidCursor, decode_cursor, encode_cursor

router = APIRouter(tags=["history"])
log = logging.getLogger("gamegpt.history")

HISTORY_FAILED_MESSAGE = "Could not load your history right now."
INVALID_CURSOR_MESSAGE = "That page link is no longer valid. Reload your history."
INVALID_RANGE_MESSAGE = "The start of the date range has to be before its end."
QUERY_FILTER_MAX = 200


class InvalidRange(ValueError):
    """`from` is not before `to`."""


def _aware(moment: datetime | None) -> datetime | None:
    """A time with a zone; one sent without a zone is read as UTC."""
    if moment is None or moment.tzinfo is not None:
        return moment
    return moment.replace(tzinfo=timezone.utc)


async def history_page(
    user_id: UUID, *, limit: int, cursor: str | None,
    q: str | None = None, since: datetime | None = None, until: datetime | None = None,
) -> HistoryResponse:
    """One page of `user_id`'s queries (TM11-85), optionally filtered (TM11-87).

    Raises InvalidCursor for a cursor not issued here and InvalidRange when
    `since` isn't before `until`. Kept apart from the route so it can be paged as
    any user, e.g. a test's own.
    """
    since, until = _aware(since), _aware(until)
    if since and until and since >= until:
        raise InvalidRange("from is not before to")
    text = (q or "").strip() or None
    after = decode_cursor(cursor) if cursor else None
    # One more than the page, to know whether an older page exists.
    entries = await repositories.list_query_history(
        user_id, limit=limit + 1,
        before=(after.created_at, after.query_id) if after else None,
        query_text=text, since=since, until=until,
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
    q: str | None = Query(
        None, max_length=QUERY_FILTER_MAX,
        # Postgres text can't hold a NUL, so one would fail the read as a 503. Refuse it
        # here as the bad input it is.
        pattern=r"^[^\x00]*$",
        description="Only queries whose text contains this, ignoring case (TM11-87).",
    ),
    since: datetime | None = Query(
        None, alias="from", description="Only queries saved at or after this time (TM11-87).",
    ),
    until: datetime | None = Query(
        None, alias="to", description="Only queries saved before this time (TM11-87).",
    ),
    limit: int = Query(HISTORY_DEFAULT_LIMIT, ge=1, le=HISTORY_MAX_LIMIT,
                       description="How many past queries to return, newest first."),
    user_id: UUID = Depends(current_user_id),
) -> HistoryResponse:
    """The caller's last `limit` queries with their ranked results."""
    try:
        page = await history_page(
            user_id, limit=limit, cursor=cursor, q=q, since=since, until=until,
        )
    except InvalidCursor as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"error": "invalid_cursor", "message": INVALID_CURSOR_MESSAGE},
        ) from exc
    except InvalidRange as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"error": "invalid_range", "message": INVALID_RANGE_MESSAGE},
        ) from exc
    except Exception as exc:
        log.exception("history read failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "db_unavailable", "message": HISTORY_FAILED_MESSAGE},
        ) from exc
    return page
