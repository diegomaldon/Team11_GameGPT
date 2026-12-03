"""Opaque page cursors for GET /api/history (TM11-85, REQ037).

History is paged by keyset, not offset: a page holds the queries older than the
last one the client already has, ordered by (created_at desc, query_id desc).
A search made while the player is paging is newer than every cursor, so it never
shifts an entry from one page to the next or shows one twice (AC: stable
ordering across pages). query_id breaks ties between queries saved in the same
microsecond.

The cursor is that last entry's (created_at, query_id), base64url-encoded JSON.
It is opaque to clients: they only pass back the `next_cursor` they were given.
"""

from __future__ import annotations

import base64
import binascii
import json
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


class InvalidCursor(ValueError):
    """The cursor wasn't one this API issued (tampered, truncated or from elsewhere)."""


@dataclass(frozen=True)
class HistoryCursor:
    """The position just after the last entry of a page."""

    created_at: datetime
    query_id: UUID


def encode_cursor(created_at: datetime, query_id: UUID) -> str:
    payload = json.dumps({"t": created_at.isoformat(), "id": str(query_id)}, separators=(",", ":"))
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> HistoryCursor:
    """The position a cursor names, or InvalidCursor."""
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
        created_at = datetime.fromisoformat(data["t"])
        query_id = UUID(data["id"])
    except (binascii.Error, UnicodeDecodeError, ValueError, KeyError, TypeError) as exc:
        raise InvalidCursor("not a history cursor") from exc
    if created_at.tzinfo is None:
        # Every saved created_at is a timestamptz; a naive one wasn't issued here.
        raise InvalidCursor("not a history cursor")
    return HistoryCursor(created_at=created_at, query_id=query_id)
