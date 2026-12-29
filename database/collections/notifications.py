"""
database/collections/notifications.py
-------------------------------------
Data-access functions for the `notifications` collection.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from bson import ObjectId
from pymongo import DESCENDING
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "notifications"


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def create_notification(
    user_id: ObjectId,
    title: str,
    message: str,
    notification_type: str = "info",
    complaint_id: Optional[str] = None,
    complaint_object_id: Optional[ObjectId] = None,
    db: Optional[Database] = None,
) -> ObjectId:
    """Create a notification for a user."""
    doc: dict[str, Any] = {
        "user_id": user_id,
        "title": title,
        "message": message,
        "type": notification_type,
        "complaint_id": complaint_id,
        "complaint_object_id": complaint_object_id,
        "is_read": False,
        "created_at": datetime.now(timezone.utc),
    }
    return _col(db).insert_one(doc).inserted_id


def list_user_notifications(
    user_id: ObjectId,
    limit: int = 30,
    db: Optional[Database] = None,
) -> list[dict[str, Any]]:
    """Return latest notifications for a user."""
    return list(
        _col(db)
        .find({"user_id": user_id})
        .sort("created_at", DESCENDING)
        .limit(min(max(1, limit), 100))
    )


def count_unread_notifications(user_id: ObjectId, db: Optional[Database] = None) -> int:
    return _col(db).count_documents({"user_id": user_id, "is_read": False})


def mark_notification_read(
    notification_id: ObjectId,
    user_id: ObjectId,
    db: Optional[Database] = None,
) -> bool:
    result = _col(db).update_one(
        {"_id": notification_id, "user_id": user_id},
        {"$set": {"is_read": True, "read_at": datetime.now(timezone.utc)}},
    )
    return result.matched_count > 0


def mark_all_notifications_read(user_id: ObjectId, db: Optional[Database] = None) -> int:
    result = _col(db).update_many(
        {"user_id": user_id, "is_read": False},
        {"$set": {"is_read": True, "read_at": datetime.now(timezone.utc)}},
    )
    return result.modified_count
