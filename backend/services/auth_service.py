"""
backend/services/auth_service.py
--------------------------------
Business logic for registration, login, logout, password reset, and profile
password changes. Keeps route handlers thin and easy to read.
"""

import secrets
from datetime import timedelta
from typing import Any

from flask import current_app, session
from pymongo.errors import DuplicateKeyError
from werkzeug.security import check_password_hash, generate_password_hash

from backend.extensions import delete_all_user_sessions
from backend.middleware.authentication import ensure_csrf_token
from backend.models.user import build_user_document, serialize_user
from backend.services.email_service import send_password_reset_email
from backend.utils.helpers import hash_token, utc_now
from backend.utils.validators import (
    is_valid_email,
    is_valid_phone,
    normalize_email,
    sanitize_text,
    validate_password_strength,
)
from database.collections.password_resets import (
    create_reset_token,
    find_valid_reset_token,
    mark_reset_token_used,
)
from database.collections.users import (
    create_user,
    find_user_by_email,
    find_user_by_id,
    update_user,
)


def register_user(payload: dict[str, Any]) -> tuple[bool, int, str, dict[str, Any] | None]:
    """
    Register a new citizen account.
    Security rule: public registration ALWAYS creates role='citizen', ignoring
    any 'role' field supplied by the client.
    """
    full_name = sanitize_text(payload.get("full_name", ""), 120)
    email = normalize_email(payload.get("email", ""))
    password = payload.get("password", "")
    phone = sanitize_text(payload.get("phone", ""), 20)
    address = sanitize_text(payload.get("address", ""), 250)

    if len(full_name) < 2:
        return False, 400, "Full name must be at least 2 characters long.", None
    if not is_valid_email(email):
        return False, 400, "Please provide a valid email address.", None

    ok_pw, pw_error = validate_password_strength(password, current_app.config["MIN_PASSWORD_LENGTH"])
    if not ok_pw:
        return False, 400, pw_error, None

    if not is_valid_phone(phone):
        return False, 400, "Please provide a valid phone number.", None

    if find_user_by_email(email):
        return False, 409, "An account with this email already exists.", None

    password_hash = generate_password_hash(password, method="pbkdf2:sha256", salt_length=16)
    user_doc = build_user_document(
        full_name=full_name,
        email=email,
        password_hash=password_hash,
        phone=phone,
        address=address,
        role="citizen",  # Hard-enforced: never trust client-supplied role
    )

    try:
        user_id = create_user(user_doc)
    except DuplicateKeyError:
        return False, 409, "An account with this email already exists.", None

    user_doc["_id"] = user_id

    # Start a clean authenticated session (regenerate session ID against fixation).
    session.clear()
    session.sid = secrets.token_urlsafe(32)
    session.new = True
    session["user_id"] = str(user_id)
    csrf_token = ensure_csrf_token()

    return (
        True,
        201,
        "Account created successfully.",
        {"user": serialize_user(user_doc), "csrf_token": csrf_token},
    )


def login_user(payload: dict[str, Any]) -> tuple[bool, int, str, dict[str, Any] | None]:
    """Authenticate an existing user with email + password."""
    email = normalize_email(payload.get("email", ""))
    password = payload.get("password", "")

    if not email or not password:
        return False, 400, "Email and password are required.", None

    user = find_user_by_email(email)
    # Use a generic error message to prevent account enumeration.
    if not user or not check_password_hash(user.get("password_hash", ""), password):
        return False, 401, "Invalid email or password.", None

    if not user.get("is_active", True):
        return False, 403, "Your account has been deactivated. Contact an administrator.", None

    update_user(user["_id"], {"last_login_at": utc_now()})
    user["last_login_at"] = utc_now()

    # Rotate session ID on login to prevent session fixation attacks.
    session.clear()
    session.sid = secrets.token_urlsafe(32)
    session.new = True
    session["user_id"] = str(user["_id"])
    csrf_token = ensure_csrf_token()

    return (
        True,
        200,
        "Signed in successfully.",
        {"user": serialize_user(user), "csrf_token": csrf_token},
    )


def logout_user() -> None:
    """Clear the server-side session in MongoDB and issue a fresh cookie."""
    session.clear()


def request_password_reset(email_raw: str) -> tuple[bool, int, str, dict[str, Any] | None]:
    """
    Generate a single-use, time-limited reset token, hash it before storage,
    and email the reset link. Always returns a generic success message so
    attackers cannot discover which emails are registered.
    """
    email = normalize_email(email_raw)
    if not is_valid_email(email):
        return False, 400, "Please enter a valid email address.", None

    generic_msg = (
        "If an account exists for that email, a password reset link has been sent. "
        "Please check your inbox and spam folder."
    )

    user = find_user_by_email(email)
    if not user or not user.get("is_active", True):
        return True, 200, generic_msg, None

    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    expires_at = utc_now() + timedelta(minutes=current_app.config["PASSWORD_RESET_MINUTES"])

    create_reset_token(user["_id"], token_hash, expires_at)

    frontend_url = current_app.config["FRONTEND_URL"].rstrip("/")
    reset_link = f"{frontend_url}/pages/reset-password.html?token={raw_token}"

    sent, status_note = send_password_reset_email(
        to_email=user["email"],
        full_name=user.get("full_name", "Citizen"),
        reset_link=reset_link,
        expires_minutes=current_app.config["PASSWORD_RESET_MINUTES"],
    )
    if not sent:
        current_app.logger.warning("Password reset email note for %s: %s", email, status_note)

    return True, 200, generic_msg, None


def reset_password_with_token(token: str, new_password: str) -> tuple[bool, int, str]:
    """Validate hashed reset token, update password, mark token used, revoke sessions."""
    raw_token = (token or "").strip()
    if not raw_token or len(raw_token) < 20:
        return False, 400, "Invalid or missing password reset token."

    ok_pw, pw_error = validate_password_strength(
        new_password, current_app.config["MIN_PASSWORD_LENGTH"]
    )
    if not ok_pw:
        return False, 400, pw_error

    token_hash = hash_token(raw_token)
    reset_record = find_valid_reset_token(token_hash)
    if not reset_record:
        return False, 400, "This reset link is invalid, expired, or has already been used."

    # Mark token used atomically before updating password.
    if not mark_reset_token_used(reset_record["_id"]):
        return False, 400, "This reset link has already been used."

    password_hash = generate_password_hash(new_password, method="pbkdf2:sha256", salt_length=16)
    updated = update_user(reset_record["user_id"], {"password_hash": password_hash})
    if not updated:
        return False, 404, "Account associated with this reset link was not found."

    # Force logout from all active sessions after password reset.
    delete_all_user_sessions(str(reset_record["user_id"]))
    return True, 200, "Your password has been reset. You can now sign in."


def change_user_password(
    user_id,
    current_password: str,
    new_password: str,
) -> tuple[bool, int, str]:
    """Change password for an already authenticated user from their profile."""
    user = find_user_by_id(user_id, include_secret=True)
    if not user:
        return False, 404, "User account not found."

    if not current_password or not check_password_hash(user.get("password_hash", ""), current_password):
        return False, 400, "Current password is incorrect."

    ok_pw, pw_error = validate_password_strength(
        new_password, current_app.config["MIN_PASSWORD_LENGTH"]
    )
    if not ok_pw:
        return False, 400, pw_error

    if check_password_hash(user.get("password_hash", ""), new_password):
        return False, 400, "New password must be different from your current password."

    new_hash = generate_password_hash(new_password, method="pbkdf2:sha256", salt_length=16)
    update_user(user["_id"], {"password_hash": new_hash})
    return True, 200, "Password updated successfully."
