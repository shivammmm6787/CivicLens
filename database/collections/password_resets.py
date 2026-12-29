"""
database/collections/password_resets.py
---------------------------------------
Data-access functions for the `password_resets` collection.

Security rules enforced here:
- Only the SHA-256 hash of a reset token is stored (never the raw token).
- Tokens are single-use (`used: False` -> `used: True`).
- Tokens expire automatically (checked in Python + TTL index in MongoDB).
"""

from datetime import datetime, timezone
from typing import Any, Optional

from bson import ObjectId
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "password_resets"


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def create_reset_token(
    user_id: ObjectId,
    token_hash: str,
    expires_at: datetime,
    db: Optional[Database] = None,
) -> ObjectId:
    """Invalidate previous unused tokens for this user and insert a new one."""
    col = _col(db)
    now = datetime.now(timezone.utc)
    col.update_many(
        {"user_id": user_id, "used": False},
        {"$set": {"used": True, "used_at": now}},
    )
    doc = {
        "user_id": user_id,
        "token_hash": token_hash,
        "expires_at": expires_at,
        "used": False,
        "created_at": now,
    }
    return col.insert_one(doc).inserted_id


def find_valid_reset_token(
    token_hash: str,
    db: Optional[Database] = None,
) -> Optional[dict[str, Any]]:
    """Return an unused, unexpired reset record matching token_hash."""
    now = datetime.now(timezone.utc)
    return _col(db).find_one(
        {
            "token_hash": token_hash,
            "used": False,
            "expires_at": {"$gt": now},
        }
    )


def mark_reset_token_used(reset_id: ObjectId, db: Optional[Database] = None) -> bool:
    """Atomically mark a reset token as consumed so it cannot be reused."""
    result = _col(db).update_one(
        {"_id": reset_id, "used": False},
        {"$set": {"used": True, "used_at": datetime.now(timezone.utc)}},
    )
    return result.modified_count == 1
