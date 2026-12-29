"""
backend/routes/auth_routes.py
-----------------------------
Authentication REST API Blueprint (`/api/auth`).
"""

from flask import Blueprint, g, request

from backend.middleware.authentication import (
    csrf_required,
    ensure_csrf_token,
    load_current_user,
    login_required,
)
from backend.models.user import serialize_user
from backend.services.auth_service import (
    login_user,
    logout_user,
    register_user,
    request_password_reset,
    reset_password_with_token,
)
from backend.utils.helpers import api_error, api_success

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.get("/csrf-token")
def get_csrf_token():
    """Issue/retrieve the CSRF token tied to the caller's server-side session."""
    token = ensure_csrf_token()
    return api_success({"csrf_token": token}, "CSRF token ready.")


@auth_bp.post("/register")
@csrf_required
def register():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = register_user(payload)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@auth_bp.post("/login")
@csrf_required
def login():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = login_user(payload)
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@auth_bp.post("/logout")
@csrf_required
def logout():
    logout_user()
    return api_success(None, "Signed out successfully.")


@auth_bp.post("/forgot-password")
@csrf_required
def forgot_password():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message, data = request_password_reset(payload.get("email", ""))
    if not ok:
        return api_error(message, status_code)
    return api_success(data, message, status_code)


@auth_bp.post("/reset-password")
@csrf_required
def reset_password():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    ok, status_code, message = reset_password_with_token(
        payload.get("token", ""),
        payload.get("new_password", ""),
    )
    if not ok:
        return api_error(message, status_code)
    return api_success(None, message, status_code)


@auth_bp.get("/me")
@login_required
def me():
    csrf_token = ensure_csrf_token()
    return api_success(
        {"user": serialize_user(g.current_user), "csrf_token": csrf_token},
        "Authenticated user loaded.",
    )
