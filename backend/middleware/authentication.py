"""
backend/middleware/authentication.py
------------------------------------
Authentication and CSRF protection decorators for Flask routes.

Key concept:
- Authentication answers: "WHO are you?"
- CSRF protection ensures state-changing requests (POST/PUT/DELETE) really
  originated from CivicLens pages and not a malicious third-party site.
"""

import secrets
from functools import wraps

from flask import g, request, session

from backend.utils.helpers import api_error
from database.collections.users import find_user_by_id


def ensure_csrf_token() -> str:
    """Ensure the current server-side session holds a CSRF token and return it."""
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return token


def verify_csrf_header() -> bool:
    """Compare X-CSRF-Token header with the session token using constant-time compare."""
    expected = session.get("csrf_token")
    provided = request.headers.get("X-CSRF-Token", "")
    if not expected or not provided:
        return False
    return secrets.compare_digest(expected, provided)


def csrf_required(view_func):
    """Protect mutating endpoints against Cross-Site Request Forgery (CSRF)."""

    @wraps(view_func)
    def wrapped(*args, **kwargs):
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            if not verify_csrf_header():
                return api_error(
                    "Invalid or missing CSRF token. Refresh the page and try again.",
                    403,
                )
        return view_func(*args, **kwargs)

    return wrapped


def load_current_user():
    """Load the logged-in user fresh from MongoDB based on session['user_id']."""
    user_id = session.get("user_id")
    if not user_id:
        return None
    try:
        user = find_user_by_id(user_id, include_secret=False)
    except Exception:
        return None
    if not user or not user.get("is_active", True):
        session.clear()
        return None
    return user


def login_required(view_func):
    """Require an authenticated active user. Attaches user document to flask.g.current_user."""

    @wraps(view_func)
    def wrapped(*args, **kwargs):
        user = load_current_user()
        if not user:
            return api_error("Authentication required. Please sign in.", 401)
        g.current_user = user
        return view_func(*args, **kwargs)

    return wrapped
