"""
backend/middleware/authorization.py
-----------------------------------
Role-Based Access Control (RBAC) decorators.

Key concept:
- Authorization answers: "WHAT are you allowed to do?"
We ALWAYS check the role loaded from MongoDB on the server—never trust a role
sent from JavaScript or cookies directly.
"""

from functools import wraps

from flask import g

from backend.middleware.authentication import load_current_user
from backend.utils.helpers import api_error


def roles_required(*allowed_roles: str):
    """Allow access only when the authenticated user has one of allowed_roles."""

    def decorator(view_func):
        @wraps(view_func)
        def wrapped(*args, **kwargs):
            user = getattr(g, "current_user", None) or load_current_user()
            if not user:
                return api_error("Authentication required. Please sign in.", 401)
            g.current_user = user
            if user.get("role") not in allowed_roles:
                return api_error("Access denied. You do not have permission for this action.", 403)
            return view_func(*args, **kwargs)

        return wrapped

    return decorator


def admin_required(view_func):
    """Shortcut decorator restricting a route strictly to administrators."""
    return roles_required("admin")(view_func)
