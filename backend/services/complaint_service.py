"""
backend/services/complaint_service.py
-------------------------------------
Core business logic for submitting, querying, updating, deleting, assigning,
and auditing civic complaints. Enforces ownership and role rules strictly on
the backend.
"""

import json
import re
from typing import Any, Optional

from bson import ObjectId
from flask import current_app
from pymongo.errors import DuplicateKeyError

from backend.models.complaint import build_complaint_document, serialize_complaint
from backend.models.complaint_update import (
    build_complaint_update_document,
    serialize_complaint_update,
)
from backend.utils.helpers import (
    delete_uploaded_image,
    generate_complaint_id,
    haversine_meters,
    keyword_similarity,
    save_image_bytes,
    utc_now,
)
from backend.utils.validators import (
    parse_object_id,
    sanitize_text,
    validate_category,
    validate_coordinates,
    validate_image_file,
    validate_priority,
    validate_status,
)
from database.collections.complaint_updates import (
    add_complaint_update,
    delete_updates_for_complaint,
    get_updates_for_complaint,
)
from database.collections.complaints import (
    create_complaint,
    delete_complaint,
    find_complaint_by_code,
    find_complaint_by_object_id,
    find_nearby_open_complaints,
    get_admin_complaint_summary,
    list_complaints,
    update_complaint,
)
from database.collections.departments import find_department_by_id
from database.collections.notifications import create_notification
from database.collections.users import count_users_by_role


def resolve_complaint_record(identifier: str) -> Optional[dict[str, Any]]:
    """Lookup a complaint either by MongoDB ObjectId or by human code (CL-YYYY-XXXXXX)."""
    oid = parse_object_id(identifier)
    if oid:
        return find_complaint_by_object_id(oid)
    return find_complaint_by_code(identifier)


def find_possible_duplicates(
    title: str,
    description: str,
    category: str,
    latitude: float,
    longitude: float,
    radius_meters: float = 250.0,
) -> list[dict[str, Any]]:
    """Identify nearby open complaints that may describe the same civic issue."""
    nearby = find_nearby_open_complaints(
        latitude=latitude,
        longitude=longitude,
        lat_delta=0.004,
        lng_delta=0.004,
        category=None,
        limit=30,
    )
    query_text = f"{title} {description}"
    matches: list[dict[str, Any]] = []

    for item in nearby:
        dist = haversine_meters(latitude, longitude, float(item["latitude"]), float(item["longitude"]))
        if dist > radius_meters:
            continue
        same_category = item.get("category") == category
        sim = keyword_similarity(query_text, f"{item.get('title', '')} {item.get('description', '')}")

        score = 0.0
        if same_category:
            score += 0.45
        score += max(0.0, 1.0 - (dist / radius_meters)) * 0.35
        score += sim * 0.40

        if score >= 0.48 or (same_category and dist <= 75.0):
            matches.append(
                {
                    "id": str(item["_id"]),
                    "complaint_id": item.get("complaint_id"),
                    "title": item.get("title"),
                    "category": item.get("category"),
                    "status": item.get("status"),
                    "distance_meters": round(dist, 1),
                    "similarity_score": round(min(score, 0.99), 2),
                }
            )

    matches.sort(key=lambda m: m["similarity_score"], reverse=True)
    return matches[:5]


def submit_complaint(
    user: dict[str, Any],
    form_data: dict[str, Any],
    image_file=None,
) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Validate and store a new complaint along with initial timeline & notification."""
    title = sanitize_text(form_data.get("title", ""), 150)
    description = sanitize_text(form_data.get("description", ""), 3000)
    category = sanitize_text(form_data.get("category", ""), 80)
    location_address = sanitize_text(form_data.get("location_address", ""), 300)
    priority_raw = sanitize_text(form_data.get("priority", "medium"), 20).lower()

    if len(title) < 3:
        return False, 400, "Complaint title must be at least 3 characters long.", None
    if len(description) < 10:
        return False, 400, "Please provide a description of at least 10 characters.", None
    if not validate_category(category):
        return False, 400, "Please select a valid civic issue category.", None

    priority = priority_raw if validate_priority(priority_raw) else "medium"

    ok_coords, lat, lng, coord_error = validate_coordinates(
        form_data.get("latitude"),
        form_data.get("longitude"),
    )
    if not ok_coords:
        return False, 400, coord_error, None

    # Optional AI suggestion metadata attached after user review.
    ai_analysis = None
    raw_ai = form_data.get("ai_analysis")
    if isinstance(raw_ai, str) and raw_ai.strip():
        try:
            parsed = json.loads(raw_ai)
            if isinstance(parsed, dict):
                ai_analysis = {
                    "suggested_category": sanitize_text(parsed.get("category", ""), 80),
                    "suggested_priority": sanitize_text(parsed.get("priority", ""), 20),
                    "confidence": parsed.get("confidence"),
                    "summary": sanitize_text(parsed.get("reasoning", ""), 400),
                    "source": "gemini",
                }
        except (ValueError, TypeError):
            ai_analysis = None
    elif isinstance(raw_ai, dict):
        ai_analysis = raw_ai

    # Validate & save optional uploaded image using Pillow + random filename.
    image_filename = None
    if image_file is not None and getattr(image_file, "filename", ""):
        ok_img, img_bytes, ext, img_error = validate_image_file(
            image_file,
            current_app.config["ALLOWED_IMAGE_EXTENSIONS"],
            current_app.config["MAX_IMAGE_SIZE_BYTES"],
        )
        if not ok_img:
            return False, 400, img_error, None
        image_filename = save_image_bytes(img_bytes, ext, current_app.config["UPLOAD_FOLDER"])

    # Retry complaint code generation in the rare event of a collision.
    inserted_id = None
    complaint_doc = None
    for _ in range(5):
        code = generate_complaint_id()
        complaint_doc = build_complaint_document(
            complaint_id=code,
            user_id=user["_id"],
            reporter_name=user.get("full_name", "Citizen"),
            reporter_email=user.get("email", ""),
            title=title,
            description=description,
            category=category,
            latitude=lat,
            longitude=lng,
            location_address=location_address,
            image_filename=image_filename,
            priority=priority,
            ai_analysis=ai_analysis,
        )
        try:
            inserted_id = create_complaint(complaint_doc)
            break
        except DuplicateKeyError:
            continue

    if inserted_id is None or complaint_doc is None:
        if image_filename:
            delete_uploaded_image(image_filename, current_app.config["UPLOAD_FOLDER"])
        return False, 500, "Could not generate a unique complaint ID. Please try again.", None

    complaint_doc["_id"] = inserted_id

    # Log initial timeline entry & send confirmation notification.
    add_complaint_update(
        build_complaint_update_document(
            complaint_object_id=inserted_id,
            message=f"Complaint submitted under '{category}' with {priority} priority.",
            updated_by_id=user["_id"],
            updated_by_name=user.get("full_name", "Citizen"),
            updated_by_role=user.get("role", "citizen"),
            old_status=None,
            new_status="pending",
        )
    )
    create_notification(
        user_id=user["_id"],
        title="Complaint Submitted",
        message=f"Your complaint {complaint_doc['complaint_id']} ('{title}') has been received.",
        notification_type="success",
        complaint_id=complaint_doc["complaint_id"],
        complaint_object_id=inserted_id,
    )

    possible_duplicates = find_possible_duplicates(title, description, category, lat, lng)
    possible_duplicates = [d for d in possible_duplicates if d["id"] != str(inserted_id)]

    return (
        True,
        201,
        "Complaint submitted successfully.",
        {
            "complaint": serialize_complaint(complaint_doc, include_reporter_email=True),
            "possible_duplicates": possible_duplicates,
        },
    )


def get_complaint_with_timeline(
    identifier: str,
    viewer: dict[str, Any],
) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Fetch complaint details + timeline history after checking ownership or admin role."""
    doc = resolve_complaint_record(identifier)
    if not doc:
        return False, 404, "Complaint not found.", None

    is_admin = viewer.get("role") == "admin"
    is_owner = str(doc.get("user_id")) == str(viewer["_id"])
    if not is_admin and not is_owner:
        return False, 403, "You do not have permission to view this complaint.", None

    updates = get_updates_for_complaint(doc["_id"])
    return (
        True,
        200,
        "Complaint fetched.",
        {
            "complaint": serialize_complaint(doc, include_reporter_email=is_admin or is_owner),
            "timeline": [serialize_complaint_update(u) for u in updates],
        },
    )


def edit_user_complaint(
    identifier: str,
    user: dict[str, Any],
    payload: dict[str, Any],
) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Allow citizens to edit their own pending complaints (or admins to edit metadata)."""
    doc = resolve_complaint_record(identifier)
    if not doc:
        return False, 404, "Complaint not found.", None

    is_admin = user.get("role") == "admin"
    is_owner = str(doc.get("user_id")) == str(user["_id"])
    if not is_admin and not is_owner:
        return False, 403, "You can only edit your own complaints.", None

    if not is_admin and doc.get("status") != "pending":
        return False, 400, "Only pending complaints can be edited by citizens.", None

    updates: dict[str, Any] = {}
    if "title" in payload:
        title = sanitize_text(payload["title"], 150)
        if len(title) < 3:
            return False, 400, "Title must be at least 3 characters long.", None
        updates["title"] = title

    if "description" in payload:
        desc = sanitize_text(payload["description"], 3000)
        if len(desc) < 10:
            return False, 400, "Description must be at least 10 characters long.", None
        updates["description"] = desc

    if "category" in payload:
        cat = sanitize_text(payload["category"], 80)
        if not validate_category(cat):
            return False, 400, "Invalid category.", None
        updates["category"] = cat

    if "location_address" in payload:
        updates["location_address"] = sanitize_text(payload["location_address"], 300)

    if "latitude" in payload and "longitude" in payload:
        ok_coords, lat, lng, err = validate_coordinates(payload["latitude"], payload["longitude"])
        if not ok_coords:
            return False, 400, err, None
        updates["latitude"] = lat
        updates["longitude"] = lng

    if is_admin and "priority" in payload:
        pr = sanitize_text(payload["priority"], 20).lower()
        if not validate_priority(pr):
            return False, 400, "Invalid priority.", None
        updates["priority"] = pr

    if not updates:
        return False, 400, "No valid fields provided to update.", None

    update_complaint(doc["_id"], updates)
    add_complaint_update(
        build_complaint_update_document(
            complaint_object_id=doc["_id"],
            message="Complaint details updated.",
            updated_by_id=user["_id"],
            updated_by_name=user.get("full_name", "User"),
            updated_by_role=user.get("role", "citizen"),
            old_status=doc.get("status"),
            new_status=doc.get("status"),
        )
    )

    refreshed = find_complaint_by_object_id(doc["_id"])
    return True, 200, "Complaint updated successfully.", {
        "complaint": serialize_complaint(refreshed, include_reporter_email=True)
    }


def remove_complaint(identifier: str, user: dict[str, Any]) -> tuple[bool, int, str]:
    """Delete a complaint (owner for pending complaints, or admin)."""
    doc = resolve_complaint_record(identifier)
    if not doc:
        return False, 404, "Complaint not found."

    is_admin = user.get("role") == "admin"
    is_owner = str(doc.get("user_id")) == str(user["_id"])
    if not is_admin and not is_owner:
        return False, 403, "You can only delete your own complaints."

    if not is_admin and doc.get("status") != "pending":
        return False, 400, "Only pending complaints can be deleted by citizens."

    delete_updates_for_complaint(doc["_id"])
    delete_uploaded_image(doc.get("image_filename"), current_app.config["UPLOAD_FOLDER"])
    delete_complaint(doc["_id"])
    return True, 200, "Complaint deleted successfully."


def build_complaint_filter(args, user_scope_id: Optional[ObjectId] = None) -> dict[str, Any]:
    """Build a safe MongoDB filter dictionary from URL query parameters."""
    query: dict[str, Any] = {}
    if user_scope_id is not None:
        query["user_id"] = user_scope_id

    category = (args.get("category") or "").strip()
    if category and validate_category(category):
        query["category"] = category

    status = (args.get("status") or "").strip().lower()
    if status and validate_status(status):
        query["status"] = status

    priority = (args.get("priority") or "").strip().lower()
    if priority and validate_priority(priority):
        query["priority"] = priority

    search = (args.get("search") or "").strip()
    if search:
        safe = re.escape(search[:80])
        query["$or"] = [
            {"complaint_id": {"$regex": safe, "$options": "i"}},
            {"title": {"$regex": safe, "$options": "i"}},
            {"description": {"$regex": safe, "$options": "i"}},
            {"location_address": {"$regex": safe, "$options": "i"}},
            {"reporter_name": {"$regex": safe, "$options": "i"}},
        ]
    return query


def admin_update_status(
    identifier: str,
    admin_user: dict[str, Any],
    payload: dict[str, Any],
) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Update a complaint's status, record timeline entry, and notify the citizen."""
    doc = resolve_complaint_record(identifier)
    if not doc:
        return False, 404, "Complaint not found.", None

    new_status = sanitize_text(payload.get("status", ""), 30).lower()
    if not validate_status(new_status):
        return False, 400, "Invalid status value.", None

    note = sanitize_text(payload.get("note", ""), 1000)
    priority_raw = sanitize_text(payload.get("priority", ""), 20).lower()

    updates: dict[str, Any] = {"status": new_status}
    if priority_raw and validate_priority(priority_raw):
        updates["priority"] = priority_raw
    if note:
        updates["admin_notes"] = note
    if new_status == "resolved":
        updates["resolved_at"] = utc_now()
    elif doc.get("status") == "resolved" and new_status != "resolved":
        updates["resolved_at"] = None

    update_complaint(doc["_id"], updates)

    readable_status = new_status.replace("_", " ").title()
    message = f"Status changed to '{readable_status}'."
    if note:
        message = f"{message} Note: {note}"

    add_complaint_update(
        build_complaint_update_document(
            complaint_object_id=doc["_id"],
            message=message,
            updated_by_id=admin_user["_id"],
            updated_by_name=admin_user.get("full_name", "Administrator"),
            updated_by_role="admin",
            old_status=doc.get("status"),
            new_status=new_status,
            department_name=doc.get("assigned_department_name"),
        )
    )

    if doc.get("user_id"):
        create_notification(
            user_id=doc["user_id"],
            title=f"Complaint {readable_status}",
            message=f"Complaint {doc['complaint_id']} is now {readable_status}." + (f" {note}" if note else ""),
            notification_type="success" if new_status == "resolved" else "info",
            complaint_id=doc["complaint_id"],
            complaint_object_id=doc["_id"],
        )

    refreshed = find_complaint_by_object_id(doc["_id"])
    return True, 200, "Complaint status updated.", {
        "complaint": serialize_complaint(refreshed, include_reporter_email=True)
    }


def admin_assign_department(
    identifier: str,
    admin_user: dict[str, Any],
    payload: dict[str, Any],
) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Assign a complaint to a municipal department and notify the citizen."""
    doc = resolve_complaint_record(identifier)
    if not doc:
        return False, 404, "Complaint not found.", None

    dept_id = parse_object_id(payload.get("department_id", ""))
    if not dept_id:
        return False, 400, "Valid department_id is required.", None

    dept = find_department_by_id(dept_id)
    if not dept:
        return False, 404, "Department not found.", None

    note = sanitize_text(payload.get("note", ""), 500)
    updates: dict[str, Any] = {
        "assigned_department_id": dept["_id"],
        "assigned_department_name": dept["name"],
    }
    # Automatically move pending complaints to under_review when assigned.
    new_status = doc.get("status", "pending")
    if new_status == "pending":
        new_status = "under_review"
        updates["status"] = new_status
    if note:
        updates["admin_notes"] = note

    update_complaint(doc["_id"], updates)

    msg = f"Assigned to {dept['name']}."
    if note:
        msg = f"{msg} Note: {note}"

    add_complaint_update(
        build_complaint_update_document(
            complaint_object_id=doc["_id"],
            message=msg,
            updated_by_id=admin_user["_id"],
            updated_by_name=admin_user.get("full_name", "Administrator"),
            updated_by_role="admin",
            old_status=doc.get("status"),
            new_status=new_status,
            department_name=dept["name"],
        )
    )

    if doc.get("user_id"):
        create_notification(
            user_id=doc["user_id"],
            title="Department Assigned",
            message=f"Complaint {doc['complaint_id']} has been assigned to {dept['name']}.",
            notification_type="info",
            complaint_id=doc["complaint_id"],
            complaint_object_id=doc["_id"],
        )

    refreshed = find_complaint_by_object_id(doc["_id"])
    return True, 200, "Department assigned successfully.", {
        "complaint": serialize_complaint(refreshed, include_reporter_email=True)
    }


def get_admin_analytics_data() -> dict[str, Any]:
    """Combine complaint metrics and user counts for the Admin Dashboard."""
    summary = get_admin_complaint_summary()
    users = count_users_by_role()
    return {
        "complaints": summary,
        "users": users,
    }
