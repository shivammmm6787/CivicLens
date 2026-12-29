"""
database/collections/complaints.py
----------------------------------
Data-access functions for the `complaints` collection.

Supports creating, reading, filtering, updating, deleting, nearby duplicate
detection, and basic aggregations for citizen and admin dashboards.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from bson import ObjectId
from pymongo import DESCENDING
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "complaints"


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def create_complaint(complaint_doc: dict[str, Any], db: Optional[Database] = None) -> ObjectId:
    """Insert a new complaint document and return its ObjectId."""
    result = _col(db).insert_one(complaint_doc)
    return result.inserted_id


def find_complaint_by_object_id(
    complaint_oid: str | ObjectId,
    db: Optional[Database] = None,
) -> Optional[dict[str, Any]]:
    """Find a complaint by MongoDB _id."""
    oid = ObjectId(complaint_oid) if not isinstance(complaint_oid, ObjectId) else complaint_oid
    return _col(db).find_one({"_id": oid})


def find_complaint_by_code(
    complaint_id: str,
    db: Optional[Database] = None,
) -> Optional[dict[str, Any]]:
    """Find a complaint by human-readable code (e.g., CL-2026-482193)."""
    return _col(db).find_one({"complaint_id": complaint_id.strip().upper()})


def list_complaints(
    filters: Optional[dict[str, Any]] = None,
    skip: int = 0,
    limit: int = 50,
    db: Optional[Database] = None,
) -> tuple[list[dict[str, Any]], int]:
    """Query complaints sorted newest-first with pagination."""
    query = filters or {}
    col = _col(db)
    total = col.count_documents(query)
    cursor = (
        col.find(query)
        .sort("created_at", DESCENDING)
        .skip(max(0, skip))
        .limit(min(max(1, limit), 200))
    )
    return list(cursor), total


def update_complaint(
    complaint_oid: str | ObjectId,
    updates: dict[str, Any],
    db: Optional[Database] = None,
) -> bool:
    """Update fields on a complaint document and bump updated_at."""
    oid = ObjectId(complaint_oid) if not isinstance(complaint_oid, ObjectId) else complaint_oid
    payload = {**updates, "updated_at": datetime.now(timezone.utc)}
    result = _col(db).update_one({"_id": oid}, {"$set": payload})
    return result.matched_count > 0


def delete_complaint(
    complaint_oid: str | ObjectId,
    db: Optional[Database] = None,
) -> bool:
    """Delete a complaint document by ObjectId."""
    oid = ObjectId(complaint_oid) if not isinstance(complaint_oid, ObjectId) else complaint_oid
    result = _col(db).delete_one({"_id": oid})
    return result.deleted_count > 0


def find_nearby_open_complaints(
    latitude: float,
    longitude: float,
    lat_delta: float = 0.005,
    lng_delta: float = 0.005,
    category: Optional[str] = None,
    limit: int = 25,
    db: Optional[Database] = None,
) -> list[dict[str, Any]]:
    """
    Find open complaints within a lat/lng bounding box (~500m by default).
    Services refine matches using exact Haversine distance and keyword overlap.
    """
    query: dict[str, Any] = {
        "status": {"$in": ["pending", "under_review", "in_progress"]},
        "latitude": {"$gte": latitude - lat_delta, "$lte": latitude + lat_delta},
        "longitude": {"$gte": longitude - lng_delta, "$lte": longitude + lng_delta},
    }
    if category:
        query["category"] = category
    return list(_col(db).find(query).sort("created_at", DESCENDING).limit(limit))


def count_user_complaints(user_id: ObjectId, db: Optional[Database] = None) -> dict[str, int]:
    """Return status breakdown counts for a specific citizen."""
    col = _col(db)
    return {
        "total": col.count_documents({"user_id": user_id}),
        "pending": col.count_documents({"user_id": user_id, "status": "pending"}),
        "under_review": col.count_documents({"user_id": user_id, "status": "under_review"}),
        "in_progress": col.count_documents({"user_id": user_id, "status": "in_progress"}),
        "resolved": col.count_documents({"user_id": user_id, "status": "resolved"}),
        "rejected": col.count_documents({"user_id": user_id, "status": "rejected"}),
    }


def get_admin_complaint_summary(db: Optional[Database] = None) -> dict[str, Any]:
    """Return overall status, category, and priority breakdowns for analytics."""
    col = _col(db)
    all_docs = list(col.find({}, {"status": 1, "category": 1, "priority": 1, "created_at": 1}))

    by_status: dict[str, int] = {
        "pending": 0,
        "under_review": 0,
        "in_progress": 0,
        "resolved": 0,
        "rejected": 0,
    }
    by_category: dict[str, int] = {}
    by_priority: dict[str, int] = {"low": 0, "medium": 0, "high": 0, "critical": 0}
    by_month: dict[str, int] = {}

    for doc in all_docs:
        st = doc.get("status", "pending")
        by_status[st] = by_status.get(st, 0) + 1

        cat = doc.get("category", "Other")
        by_category[cat] = by_category.get(cat, 0) + 1

        pr = doc.get("priority", "medium")
        by_priority[pr] = by_priority.get(pr, 0) + 1

        created = doc.get("created_at")
        if created:
            key = created.strftime("%Y-%m")
            by_month[key] = by_month.get(key, 0) + 1

    total = len(all_docs)
    resolved = by_status.get("resolved", 0)
    resolution_rate = round((resolved / total) * 100, 1) if total > 0 else 0.0

    return {
        "total": total,
        "resolution_rate": resolution_rate,
        "by_status": by_status,
        "by_category": by_category,
        "by_priority": by_priority,
        "by_month": dict(sorted(by_month.items())),
    }
