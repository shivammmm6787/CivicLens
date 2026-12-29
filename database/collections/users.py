"""
database/collections/users.py
-----------------------------
Data-access functions for the `users` collection.

Every MongoDB query for user accounts lives here so routes and services stay
clean and readable. Notice we NEVER store plain-text passwords and we keep
password_hash out of public responses.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from bson import ObjectId
from pymongo import DESCENDING
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "users"

# Projection that removes password_hash before returning user records outward.
PUBLIC_USER_PROJECTION = {"password_hash": 0}


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def create_user(user_doc: dict[str, Any], db: Optional[Database] = None) -> ObjectId:
    """Insert a new user document and return its ObjectId."""
    result = _col(db).insert_one(user_doc)
    return result.inserted_id


def find_user_by_email(email: str, db: Optional[Database] = None) -> Optional[dict[str, Any]]:
    """Find a user by normalized lowercase email (includes password_hash for login)."""
    return _col(db).find_one({"email": email.strip().lower()})


def find_user_by_id(
    user_id: str | ObjectId,
    include_secret: bool = False,
    db: Optional[Database] = None,
) -> Optional[dict[str, Any]]:
    """Find a user by ObjectId. Hides password_hash unless include_secret=True."""
    oid = ObjectId(user_id) if not isinstance(user_id, ObjectId) else user_id
    projection = None if include_secret else PUBLIC_USER_PROJECTION
    return _col(db).find_one({"_id": oid}, projection)


def update_user(
    user_id: str | ObjectId,
    updates: dict[str, Any],
    db: Optional[Database] = None,
) -> bool:
    """Update allowed fields on a user document."""
    oid = ObjectId(user_id) if not isinstance(user_id, ObjectId) else user_id
    payload = {**updates, "updated_at": datetime.now(timezone.utc)}
    result = _col(db).update_one({"_id": oid}, {"$set": payload})
    return result.matched_count > 0


def list_users(
    role: Optional[str] = None,
    search: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
    db: Optional[Database] = None,
) -> tuple[list[dict[str, Any]], int]:
    """List users (for admin management) with optional role and search filters."""
    query: dict[str, Any] = {}
    if role in ("citizen", "admin"):
        query["role"] = role
    if search:
        safe = search.strip()
        query["$or"] = [
            {"full_name": {"$regex": safe, "$options": "i"}},
            {"email": {"$regex": safe, "$options": "i"}},
        ]

    col = _col(db)
    total = col.count_documents(query)
    cursor = (
        col.find(query, PUBLIC_USER_PROJECTION)
        .sort("created_at", DESCENDING)
        .skip(max(0, skip))
        .limit(min(max(1, limit), 100))
    )
    return list(cursor), total


def count_users_by_role(db: Optional[Database] = None) -> dict[str, int]:
    """Return counts of total, citizen, and admin users."""
    col = _col(db)
    return {
        "total": col.count_documents({}),
        "citizens": col.count_documents({"role": "citizen"}),
        "admins": col.count_documents({"role": "admin"}),
        "active": col.count_documents({"is_active": True}),
    }
