"""
backend/models/complaint_update.py
----------------------------------
Document builder and JSON serializer for ComplaintUpdate timeline entries
and Notification documents.
"""

from typing import Any, Optional

from bson import ObjectId

from backend.utils.helpers import iso_format, utc_now


def build_complaint_update_document(
    complaint_object_id: ObjectId,
    message: str,
    updated_by_id: Optional[ObjectId],
    updated_by_name: str,
    updated_by_role: str,
    old_status: Optional[str] = None,
    new_status: Optional[str] = None,
    department_name: Optional[str] = None,
) -> dict[str, Any]:
    return {
        "complaint_object_id": complaint_object_id,
        "message": message.strip(),
        "updated_by_id": updated_by_id,
        "updated_by_name": updated_by_name,
        "updated_by_role": updated_by_role,
        "old_status": old_status,
        "new_status": new_status,
        "department_name": department_name,
        "created_at": utc_now(),
    }


def serialize_complaint_update(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "complaint_object_id": str(doc["complaint_object_id"]),
        "message": doc.get("message", ""),
        "updated_by_name": doc.get("updated_by_name", "System"),
        "updated_by_role": doc.get("updated_by_role", "system"),
        "old_status": doc.get("old_status"),
        "new_status": doc.get("new_status"),
        "department_name": doc.get("department_name"),
        "created_at": iso_format(doc.get("created_at")),
    }


def serialize_notification(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title", ""),
        "message": doc.get("message", ""),
        "type": doc.get("type", "info"),
        "complaint_id": doc.get("complaint_id"),
        "complaint_object_id": str(doc["complaint_object_id"]) if doc.get("complaint_object_id") else None,
        "is_read": bool(doc.get("is_read", False)),
        "created_at": iso_format(doc.get("created_at")),
    }
