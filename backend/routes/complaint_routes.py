"""
backend/routes/complaint_routes.py
----------------------------------
Citizen complaint reporting, tracking, CRUD, departments, map feed, and
safe image serving REST API Blueprint (`/api/complaints`).
"""

from pathlib import Path

from flask import Blueprint, current_app, g, request, send_from_directory

from backend.middleware.authentication import csrf_required, login_required
from backend.models.complaint import serialize_complaint
from backend.services.complaint_service import (
    build_complaint_filter,
    edit_user_complaint,
    get_complaint_with_timeline,
    remove_complaint,
    submit_complaint,
)
from backend.utils.helpers import api_error, api_success
from database.collections.complaints import list_complaints
from database.collections.departments import list_departments
from database.connection import get_db

complaint_bp = Blueprint("complaints", __name__, url_prefix="/api/complaints")


@complaint_bp.get("/departments")
def get_public_departments():
    """List active municipal departments (public read-only reference)."""
    depts = list_departments()
    return api_success(
        {
            "departments": [
                {
                    "id": str(d["_id"]),
                    "name": d.get("name"),
                    "code": d.get("code"),
                    "description": d.get("description", ""),
                    "categories": d.get("categories", []),
                }
                for d in depts
            ]
        },
        "Departments loaded.",
    )


@complaint_bp.get("/public-map")
def get_public_map_points():
    """Return anonymized civic issue pins for the landing page live map."""
    docs, _ = list_complaints({}, skip=0, limit=150)
    points = [
        {
            "complaint_id": d.get("complaint_id"),
            "title": d.get("title"),
            "category": d.get("category"),
            "status": d.get("status"),
            "priority": d.get("priority"),
            "latitude": d.get("latitude"),
            "longitude": d.get("longitude"),
            "location_address": d.get("location_address", ""),
        }
        for d in docs
        if d.get("latitude") is not None and d.get("longitude") is not None
    ]
    return api_success({"points": points}, "Map points loaded.")


@complaint_bp.get("/uploads/<path:filename>")
@login_required
def serve_uploaded_image(filename: str):
    """
    Serve an uploaded complaint photo safely only to its owner or an admin.
    Uses Path.name to block directory traversal attempts (e.g. ../../.env).
    """
    safe_name = Path(filename).name
    if safe_name != filename:
        return api_error("Invalid filename.", 400)

    record = get_db()["complaints"].find_one({"image_filename": safe_name}, {"user_id": 1})
    if not record:
        return api_error("Image not found.", 404)

    is_admin = g.current_user.get("role") == "admin"
    is_owner = str(record.get("user_id")) == str(g.current_user["_id"])
    if not is_admin and not is_owner:
        return api_error("You do not have permission to view this image.", 403)

    return send_from_directory(current_app.config["UPLOAD_FOLDER"], safe_name)


@complaint_bp.post("")
@login_required
@csrf_required
def create_new_complaint():
    # Support both multipart/form-data (with image) and application/json.
    if request.content_type and "multipart/form-data" in request.content_type:
        form_data = request.form.to_dict()
        image_file = request.files.get("image")
    else:
        form_data = request.get_json(silent=True)
        if not isinstance(form_data, dict):
            return api_error("Valid form data or JSON body is required.", 400)
        image_file = None

    ok, status_code, message, data = submit_complaint(g.current_user, form_data, image_file)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@complaint_bp.get("")
@login_required
def list_my_complaints():
    """Return complaints belonging strictly to the currently logged-in citizen."""
    try:
        page = max(1, int(request.args.get("page", 1)))
        limit = min(max(1, int(request.args.get("limit", 20))), 100)
    except ValueError:
        return api_error("Pagination parameters must be valid integers.", 400)

    filters = build_complaint_filter(request.args, user_scope_id=g.current_user["_id"])
    docs, total = list_complaints(filters, skip=(page - 1) * limit, limit=limit)
    return api_success(
        {
            "complaints": [serialize_complaint(d, include_reporter_email=True) for d in docs],
            "total": total,
            "page": page,
            "limit": limit,
        },
        "Complaints loaded.",
    )


@complaint_bp.get("/<complaint_id>")
@login_required
def get_single_complaint(complaint_id: str):
    ok, status_code, message, data = get_complaint_with_timeline(complaint_id, g.current_user)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@complaint_bp.put("/<complaint_id>")
@login_required
@csrf_required
def update_single_complaint(complaint_id: str):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = edit_user_complaint(complaint_id, g.current_user, payload)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@complaint_bp.delete("/<complaint_id>")
@login_required
@csrf_required
def delete_single_complaint(complaint_id: str):
    ok, status_code, message = remove_complaint(complaint_id, g.current_user)
    if not ok:
        return api_error(message, status_code)
    return api_success(None, message, status_code)
