"""
backend/models/user.py
----------------------
Document builders and JSON serializers for User records.
Notice: MongoDB is NoSQL (schemaless), so "models" in PyMongo act as clean
blueprints that standardize document structure and strip secret fields.
"""

from typing import Any

from backend.utils.helpers import iso_format, utc_now


def build_user_document(
    full_name: str,
    email: str,
    password_hash: str,
    phone: str = "",
    address: str = "",
    role: str = "citizen",
) -> dict[str, Any]:
    """Create a normalized MongoDB document for a new user."""
    now = utc_now()
    return {
        "full_name": full_name.strip(),
        "email": email.strip().lower(),
        "password_hash": password_hash,
        "phone": phone.strip(),
        "address": address.strip(),
        "role": role if role in ("citizen", "admin") else "citizen",
        "is_active": True,
        "created_at": now,
        "updated_at": now,
        "last_login_at": None,
    }


def serialize_user(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    """Convert a MongoDB user document into a safe JSON dict (no password_hash)."""
    if not doc:
        return None
    return {
        "id": str(doc["_id"]),
        "full_name": doc.get("full_name", ""),
        "email": doc.get("email", ""),
        "phone": doc.get("phone", ""),
        "address": doc.get("address", ""),
        "role": doc.get("role", "citizen"),
        "is_active": bool(doc.get("is_active", True)),
        "created_at": iso_format(doc.get("created_at")),
        "updated_at": iso_format(doc.get("updated_at")),
        "last_login_at": iso_format(doc.get("last_login_at")),
    }
