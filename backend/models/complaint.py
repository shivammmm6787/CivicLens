"""
backend/models/complaint.py
---------------------------
Document builder and JSON serializer for Complaint records.
"""

from typing import Any, Optional

from bson import ObjectId

from backend.utils.helpers import iso_format, utc_now


def build_complaint_document(
    complaint_id: str,
    user_id: ObjectId,
    reporter_name: str,
    reporter_email: str,
    title: str,
    description: str,
    category: str,
    latitude: float,
    longitude: float,
    location_address: str = "",
    image_filename: Optional[str] = None,
    priority: str = "medium",
    ai_analysis: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Create a standardized MongoDB document for a new civic complaint."""
    now = utc_now()
    return {
        "complaint_id": complaint_id,
        "user_id": user_id,
        "reporter_name": reporter_name,
        "reporter_email": reporter_email,
        "title": title.strip(),
        "description": description.strip(),
        "category": category,
        "status": "pending",
        "priority": priority,
        "location_address": location_address.strip(),
        "latitude": float(latitude),
        "longitude": float(longitude),
        "image_filename": image_filename,
        "assigned_department_id": None,
        "assigned_department_name": None,
        "admin_notes": "",
        "ai_analysis": ai_analysis,
        "reported_at": now,
        "created_at": now,
        "updated_at": now,
        "resolved_at": None,
    }


def serialize_complaint(doc: dict[str, Any] | None, include_reporter_email: bool = False) -> dict[str, Any] | None:
    """Convert a MongoDB complaint document into a JSON-serializable dict."""
    if not doc:
        return None

    image_filename = doc.get("image_filename")
    payload = {
        "id": str(doc["_id"]),
        "complaint_id": doc.get("complaint_id", ""),
        "user_id": str(doc["user_id"]) if doc.get("user_id") else None,
        "reporter_name": doc.get("reporter_name", "Citizen"),
        "title": doc.get("title", ""),
        "description": doc.get("description", ""),
        "category": doc.get("category", "Other"),
        "status": doc.get("status", "pending"),
        "priority": doc.get("priority", "medium"),
        "location_address": doc.get("location_address", ""),
        "latitude": doc.get("latitude"),
        "longitude": doc.get("longitude"),
        "image_filename": image_filename,
        "image_url": f"/api/complaints/uploads/{image_filename}" if image_filename else None,
        "assigned_department_id": str(doc["assigned_department_id"]) if doc.get("assigned_department_id") else None,
        "assigned_department_name": doc.get("assigned_department_name"),
        "admin_notes": doc.get("admin_notes", ""),
        "ai_analysis": doc.get("ai_analysis"),
        "reported_at": iso_format(doc.get("reported_at") or doc.get("created_at")),
        "created_at": iso_format(doc.get("created_at")),
        "updated_at": iso_format(doc.get("updated_at")),
        "resolved_at": iso_format(doc.get("resolved_at")),
    }
    if include_reporter_email:
        payload["reporter_email"] = doc.get("reporter_email", "")
    return payload
