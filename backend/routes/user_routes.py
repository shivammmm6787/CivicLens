"""
backend/routes/user_routes.py
-----------------------------
Citizen profile, dashboard statistics, password change, and notifications
REST API Blueprint (`/api/users`).
"""

from flask import Blueprint, g, request

from backend.middleware.authentication import csrf_required, login_required
from backend.models.complaint_update import serialize_notification
from backend.models.user import serialize_user
from backend.services.auth_service import change_user_password
from backend.utils.helpers import api_error, api_success
from backend.utils.validators import is_valid_phone, parse_object_id, sanitize_text
from database.collections.complaints import count_user_complaints
from database.collections.notifications import (
    count_unread_notifications,
    list_user_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)
from database.collections.users import find_user_by_id, update_user

user_bp = Blueprint("users", __name__, url_prefix="/api/users")


@user_bp.get("/profile")
@login_required
def get_profile():
    return api_success({"user": serialize_user(g.current_user)}, "Profile loaded.")


@user_bp.put("/profile")
@login_required
@csrf_required
def update_profile():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    updates = {}
    if "full_name" in payload:
        full_name = sanitize_text(payload.get("full_name", ""), 120)
        if len(full_name) < 2:
            return api_error("Full name must be at least 2 characters long.", 400)
        updates["full_name"] = full_name

    if "phone" in payload:
        phone = sanitize_text(payload.get("phone", ""), 20)
        if not is_valid_phone(phone):
            return api_error("Please provide a valid phone number.", 400)
        updates["phone"] = phone

    if "address" in payload:
        updates["address"] = sanitize_text(payload.get("address", ""), 250)

    if not updates:
        return api_error("No valid profile fields provided.", 400)

    # Explicitly ignore role/email/is_active changes from self-service profile updates.
    update_user(g.current_user["_id"], updates)
    refreshed = find_user_by_id(g.current_user["_id"], include_secret=False)
    return api_success({"user": serialize_user(refreshed)}, "Profile updated successfully.")


@user_bp.put("/password")
@login_required
@csrf_required
def update_password():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message = change_user_password(
        g.current_user["_id"],
        payload.get("current_password", ""),
        payload.get("new_password", ""),
    )
    if not ok:
        return api_error(message, status_code)
    return api_success(None, message, status_code)


@user_bp.get("/stats")
@login_required
def get_my_stats():
    counts = count_user_complaints(g.current_user["_id"])
    unread = count_unread_notifications(g.current_user["_id"])
    return api_success(
        {"complaints": counts, "unread_notifications": unread},
        "Dashboard stats loaded.",
    )


@user_bp.get("/notifications")
@login_required
def get_notifications():
    items = list_user_notifications(g.current_user["_id"], limit=30)
    unread = count_unread_notifications(g.current_user["_id"])
    return api_success(
        {
            "notifications": [serialize_notification(n) for n in items],
            "unread_count": unread,
        },
        "Notifications loaded.",
    )


@user_bp.put("/notifications/<notification_id>/read")
@login_required
@csrf_required
def read_one_notification(notification_id: str):
    nid = parse_object_id(notification_id)
    if not nid:
        return api_error("Invalid notification ID.", 400)

    updated = mark_notification_read(nid, g.current_user["_id"])
    if not updated:
        return api_error("Notification not found.", 404)
    return api_success(None, "Notification marked as read.")


@user_bp.put("/notifications/read-all")
@login_required
@csrf_required
def read_all_notifications():
    count = mark_all_notifications_read(g.current_user["_id"])
    return api_success({"marked_count": count}, "All notifications marked as read.")
