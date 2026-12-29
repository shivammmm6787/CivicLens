"""
database/collections/complaint_updates.py
-----------------------------------------
Data-access functions for the `complaint_updates` audit timeline collection.
Every time a complaint is submitted, edited, assigned, or changes status, we
append an immutable update document here.
"""

from typing import Any, Optional

from bson import ObjectId
from pymongo import ASCENDING
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "complaint_updates"


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def add_complaint_update(doc: dict[str, Any], db: Optional[Database] = None) -> ObjectId:
    """Append a timeline entry for a complaint."""
    return _col(db).insert_one(doc).inserted_id


def get_updates_for_complaint(
    complaint_oid: str | ObjectId,
    db: Optional[Database] = None,
) -> list[dict[str, Any]]:
    """Fetch chronological history for one complaint."""
    oid = ObjectId(complaint_oid) if not isinstance(complaint_oid, ObjectId) else complaint_oid
    return list(_col(db).find({"complaint_object_id": oid}).sort("created_at", ASCENDING))


def delete_updates_for_complaint(
    complaint_oid: str | ObjectId,
    db: Optional[Database] = None,
) -> int:
    """Remove history entries when a complaint itself is deleted."""
    oid = ObjectId(complaint_oid) if not isinstance(complaint_oid, ObjectId) else complaint_oid
    return _col(db).delete_many({"complaint_object_id": oid}).deleted_count
