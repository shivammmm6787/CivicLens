"""
backend/routes/admin_routes.py
------------------------------
Administrator-only REST API Blueprint (`/api/admin`).
Every endpoint enforces `@admin_required` (strict server-side role verification).
"""

from flask import Blueprint, g, request
from pymongo.errors import DuplicateKeyError

from backend.middleware.authentication import csrf_required, login_required
from backend.middleware.authorization import admin_required
from backend.models.complaint import serialize_complaint
from backend.models.user import serialize_user
from backend.services.complaint_service import (
    admin_assign_department,
    admin_update_status,
    build_complaint_filter,
    get_admin_analytics_data,
)
from backend.utils.helpers import api_error, api_success, utc_now
from backend.utils.validators import is_valid_email, parse_object_id, sanitize_text
from database.collections.complaints import list_complaints
from database.collections.departments import create_department, list_departments
from database.collections.users import find_user_by_id, list_users, update_user

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@admin_bp.get("/complaints")
@login_required
@admin_required
def admin_list_complaints():
    try:
        page = max(1, int(request.args.get("page", 1)))
        limit = min(max(1, int(request.args.get("limit", 50))), 200)
    except ValueError:
        return api_error("Pagination parameters must be valid integers.", 400)

    filters = build_complaint_filter(request.args, user_scope_id=None)
    docs, total = list_complaints(filters, skip=(page - 1) * limit, limit=limit)
    return api_success(
        {
            "complaints": [serialize_complaint(d, include_reporter_email=True) for d in docs],
            "total": total,
            "page": page,
            "limit": limit,
        },
        "All complaints loaded.",
    )


@admin_bp.put("/complaints/<complaint_id>/status")
@login_required
@admin_required
@csrf_required
def admin_change_status(complaint_id: str):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = admin_update_status(complaint_id, g.current_user, payload)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@admin_bp.put("/complaints/<complaint_id>/assign")
@login_required
@admin_required
@csrf_required
def admin_assign(complaint_id: str):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = admin_assign_department(complaint_id, g.current_user, payload)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@admin_bp.get("/analytics")
@login_required
@admin_required
def admin_analytics():
    data = get_admin_analytics_data()
    return api_success(data, "Analytics loaded.")


@admin_bp.get("/users")
@login_required
@admin_required
def admin_list_users():
    role = (request.args.get("role") or "").strip().lower() or None
    search = (request.args.get("search") or "").strip() or None
    users, total = list_users(role=role, search=search, skip=0, limit=100)
    return api_success(
        {"users": [serialize_user(u) for u in users], "total": total},
        "Users loaded.",
    )


@admin_bp.put("/users/<user_id>/status")
@login_required
@admin_required
@csrf_required
def admin_toggle_user_status(user_id: str):
    oid = parse_object_id(user_id)
    if not oid:
        return api_error("Invalid user ID.", 400)

    if str(oid) == str(g.current_user["_id"]):
        return api_error("You cannot deactivate your own admin account.", 400)

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not isinstance(payload.get("is_active"), bool):
        return api_error("Boolean 'is_active' field is required.", 400)

    target = find_user_by_id(oid)
    if not target:
        return api_error("User not found.", 404)

    update_user(oid, {"is_active": payload["is_active"]})
    refreshed = find_user_by_id(oid)
    return api_success(
        {"user": serialize_user(refreshed)},
        "User account status updated.",
    )


@admin_bp.get("/departments")
@login_required
@admin_required
def admin_departments():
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
                    "email": d.get("email", ""),
                }
                for d in depts
            ]
        },
        "Departments loaded.",
    )


@admin_bp.post("/departments")
@login_required
@admin_required
@csrf_required
def admin_create_department():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    name = sanitize_text(payload.get("name", ""), 100)
    code = sanitize_text(payload.get("code", ""), 20).upper()
    description = sanitize_text(payload.get("description", ""), 300)
    email = sanitize_text(payload.get("email", ""), 254).lower()
    categories = payload.get("categories", [])
    if not isinstance(categories, list):
        categories = []

    if len(name) < 2 or len(code) < 2:
        return api_error("Department name and code are required.", 400)
    if email and not is_valid_email(email):
        return api_error("Invalid department email address.", 400)

    doc = {
        "name": name,
        "code": code,
        "description": description,
        "categories": [sanitize_text(c, 80) for c in categories if c],
        "email": email,
        "is_active": True,
        "created_at": utc_now(),
    }
    try:
        dept_id = create_department(doc)
    except DuplicateKeyError:
        return api_error("A department with that name or code already exists.", 409)

    return api_success(
        {"department": {"id": str(dept_id), "name": name, "code": code, "description": description}},
        "Department created.",
        201,
    )
