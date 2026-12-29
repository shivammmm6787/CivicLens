"""
database/indexes.py
-------------------
Creates MongoDB collection validators ($jsonSchema) and indexes.

Why indexes matter:
Without an index, MongoDB scans every single document in a collection to find
a match (slow!). Indexes act like a book's index—making lookups, unique email
checks, and sorting much faster.
"""

import logging
from pymongo import ASCENDING, DESCENDING, TEXT
from pymongo.database import Database
from pymongo.errors import OperationFailure

from database.collections.departments import seed_default_departments
from database.connection import get_db

logger = logging.getLogger(__name__)


# Optional $jsonSchema validation rules enforced by MongoDB itself
# as an extra safety net behind Python-side validation.
COLLECTION_VALIDATORS = {
    "users": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["full_name", "email", "password_hash", "role", "created_at"],
            "properties": {
                "full_name": {"bsonType": "string", "minLength": 2, "maxLength": 120},
                "email": {"bsonType": "string", "minLength": 5, "maxLength": 254},
                "password_hash": {"bsonType": "string"},
                "role": {"enum": ["citizen", "admin"]},
                "is_active": {"bsonType": "bool"},
            },
        }
    },
    "complaints": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": [
                "complaint_id",
                "user_id",
                "title",
                "description",
                "category",
                "status",
                "priority",
                "latitude",
                "longitude",
                "created_at",
            ],
            "properties": {
                "complaint_id": {"bsonType": "string"},
                "title": {"bsonType": "string", "minLength": 3, "maxLength": 150},
                "description": {"bsonType": "string", "minLength": 10, "maxLength": 3000},
                "category": {
                    "enum": [
                        "Road Potholes",
                        "Garbage Problem",
                        "Water Leakage",
                        "Broken Streetlight",
                        "Drainage Problem",
                        "Damaged Public Infrastructure",
                        "Other",
                    ]
                },
                "status": {
                    "enum": ["pending", "under_review", "in_progress", "resolved", "rejected"]
                },
                "priority": {"enum": ["low", "medium", "high", "critical"]},
                "latitude": {"bsonType": ["double", "int"]},
                "longitude": {"bsonType": ["double", "int"]},
            },
        }
    },
    "departments": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "code", "categories"],
            "properties": {
                "name": {"bsonType": "string"},
                "code": {"bsonType": "string"},
                "categories": {"bsonType": "array"},
            },
        }
    },
    "complaint_updates": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["complaint_object_id", "message", "updated_by_role", "created_at"],
        }
    },
    "password_resets": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "token_hash", "expires_at", "used", "created_at"],
            "properties": {
                "token_hash": {"bsonType": "string"},
                "used": {"bsonType": "bool"},
            },
        }
    },
    "notifications": {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "title", "message", "is_read", "created_at"],
            "properties": {
                "is_read": {"bsonType": "bool"},
            },
        }
    },
}


def _apply_validators(db: Database) -> None:
    """Create collections with schema validators, or update existing ones."""
    existing = set(db.list_collection_names())
    for name, validator in COLLECTION_VALIDATORS.items():
        try:
            if name not in existing:
                db.create_collection(name, validator=validator, validationLevel="moderate")
            else:
                db.command(
                    "collMod",
                    name,
                    validator=validator,
                    validationLevel="moderate",
                )
        except OperationFailure as exc:
            # Shared/restricted Atlas tiers sometimes disallow collMod; log and continue.
            logger.warning("Could not apply validator for '%s': %s", name, exc)


def ensure_indexes(db: Database | None = None, apply_validators: bool = True) -> None:
    """Ensure all collections, validators, indexes, and default departments exist."""
    target_db = db if db is not None else get_db()

    if apply_validators:
        _apply_validators(target_db)

    # 1. users collection
    target_db.users.create_index([("email", ASCENDING)], unique=True, name="uniq_user_email")
    target_db.users.create_index([("role", ASCENDING), ("created_at", DESCENDING)], name="idx_user_role_created")

    # 2. complaints collection
    target_db.complaints.create_index([("complaint_id", ASCENDING)], unique=True, name="uniq_complaint_id")
    target_db.complaints.create_index([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_complaint_user_created")
    target_db.complaints.create_index([("status", ASCENDING), ("priority", DESCENDING), ("created_at", DESCENDING)], name="idx_complaint_status_priority")
    target_db.complaints.create_index([("category", ASCENDING), ("status", ASCENDING)], name="idx_complaint_category_status")
    target_db.complaints.create_index([("latitude", ASCENDING), ("longitude", ASCENDING)], name="idx_complaint_lat_lng")
    target_db.complaints.create_index([("assigned_department_id", ASCENDING)], name="idx_complaint_dept")
    try:
        target_db.complaints.create_index(
            [("title", TEXT), ("description", TEXT), ("location_address", TEXT)],
            name="txt_complaint_search",
        )
    except OperationFailure as exc:
        logger.warning("Could not create text index on complaints: %s", exc)

    # 3. departments collection
    target_db.departments.create_index([("code", ASCENDING)], unique=True, name="uniq_dept_code")
    target_db.departments.create_index([("name", ASCENDING)], unique=True, name="uniq_dept_name")

    # 4. complaint_updates collection (timeline history)
    target_db.complaint_updates.create_index(
        [("complaint_object_id", ASCENDING), ("created_at", ASCENDING)],
        name="idx_updates_complaint_time",
    )

    # 5. password_resets collection (auto-deletes expired tokens via TTL index)
    target_db.password_resets.create_index([("token_hash", ASCENDING)], unique=True, name="uniq_reset_token_hash")
    target_db.password_resets.create_index([("user_id", ASCENDING)], name="idx_reset_user")
    target_db.password_resets.create_index(
        [("expires_at", ASCENDING)],
        expireAfterSeconds=0,
        name="ttl_reset_expires",
    )

    # 6. notifications collection
    target_db.notifications.create_index(
        [("user_id", ASCENDING), ("is_read", ASCENDING), ("created_at", DESCENDING)],
        name="idx_notifications_user_read",
    )

    # 7. sessions collection (server-side sessions auto-expire via TTL index)
    target_db.sessions.create_index(
        [("expires_at", ASCENDING)],
        expireAfterSeconds=0,
        name="ttl_session_expires",
    )
    target_db.sessions.create_index([("user_id", ASCENDING)], name="idx_session_user")

    # Seed default municipal departments idempotently
    seed_default_departments(target_db)


if __name__ == "__main__":
    ensure_indexes()
    print("Indexes, validators, and default departments are ready.")
