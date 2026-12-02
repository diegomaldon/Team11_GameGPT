"""POST /api/feedback (TM11-83, REQ016).

Stores the player's feedback on one recommendation: a feedback_type
(NOT_INTERESTED, ALREADY_PLAYED or WISHLISTED), an optional comment, and the
database's created_at. The user's next recommend reads it back: TM11-86's
feedback profile shifts retrieval toward what they wishlisted and away from
what they weren't interested in (api/services/feedback_weighting.py).

One feedback per recommendation, enforced by the database's unique key, and
the first submission wins. A repeat (a double click, or a retry after a lost
response) stores nothing and answers with what is already stored, so a client
can always show the stored feedback without a second request:

  201  stored by this request                  FeedbackResponse, duplicate false
  200  the recommendation already had feedback FeedbackResponse, duplicate true
  404  recommendation_not_found  no recommendation at that rank in one of the
                                 user's queries (unknown query, or history not
                                 saved)
  422  thumbs_up_unsupported     a thumbs-up `vote` on the hosted schema, which
                                 stores only feedback types; or a body that
                                 fails validation
  503  db_unavailable            the database write failed, logged with the cause

The old thumbs `vote` is still read from older clients; the web app sends
feedback_type since TM11-82. Down is NOT_INTERESTED; up is kept as a vote on the
local schema only.
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status

from api.auth import current_user_id
from api.db import repositories
from api.models import FeedbackRequest, FeedbackResponse

router = APIRouter(tags=["feedback"])
log = logging.getLogger("gamegpt.feedback")

RECOMMENDATION_NOT_FOUND_MESSAGE = "We couldn't find that recommendation."
THUMBS_UP_UNSUPPORTED_MESSAGE = (
    "Thumbs-up isn't a feedback type. Send feedback_type instead."
)
FEEDBACK_FAILED_MESSAGE = "Could not persist feedback."


@router.post(
    "/feedback",
    response_model=FeedbackResponse,
    status_code=status.HTTP_201_CREATED,
    responses={
        200: {"model": FeedbackResponse,
              "description": "The recommendation already had feedback; nothing was stored."},
        404: {"description": "No recommendation at that rank in one of the user's queries."},
        422: {"description": "A thumbs-up on the hosted schema, or an invalid body."},
        503: {"description": "The database write failed."},
    },
)
async def feedback(
    req: FeedbackRequest, response: Response, user_id: UUID = Depends(current_user_id)
) -> FeedbackResponse:
    try:
        stored = await repositories.insert_feedback(user_id, req)
    except repositories.ThumbsUpUnsupported as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"error": "thumbs_up_unsupported", "message": THUMBS_UP_UNSUPPORTED_MESSAGE},
        ) from exc
    except Exception as exc:
        log.exception("feedback persistence failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "db_unavailable", "message": FEEDBACK_FAILED_MESSAGE},
        ) from exc
    if stored is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error": "recommendation_not_found",
                    "message": RECOMMENDATION_NOT_FOUND_MESSAGE},
        )

    if stored.duplicate:
        response.status_code = status.HTTP_200_OK
    log.info(
        "feedback.stored" if not stored.duplicate else "feedback.duplicate",
        extra={"query_id": str(req.query_id), "rank": req.rank,
               "feedback_type": stored.feedback_type.value if stored.feedback_type else None},
    )
    return stored
