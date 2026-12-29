"""
database/collections/departments.py
-----------------------------------
Data-access functions and default seed data for the `departments` collection.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from bson import ObjectId
from pymongo import ASCENDING
from pymongo.database import Database

from database.connection import get_db

COLLECTION_NAME = "departments"

DEFAULT_DEPARTMENTS = [
    {
        "name": "Roads & Highways",
        "code": "ROADS",
        "description": "Potholes, broken pavements, road cracks, and traffic signage.",
        "categories": ["Road Potholes"],
        "email": "roads@civiclens.local",
    },
    {
        "name": "Sanitation & Waste Management",
        "code": "SANITATION",
        "description": "Garbage overflow, missed pickups, illegal dumping, and street sweeping.",
        "categories": ["Garbage Problem"],
        "email": "sanitation@civiclens.local",
    },
    {
        "name": "Water Supply Board",
        "code": "WATER",
        "description": "Burst pipes, water leakage, low pressure, and supply disruptions.",
        "categories": ["Water Leakage"],
        "email": "water@civiclens.local",
    },
    {
        "name": "Electrical & Street Lighting",
        "code": "LIGHTING",
        "description": "Non-functional streetlights, exposed wiring, and dark public zones.",
        "categories": ["Broken Streetlight"],
        "email": "lighting@civiclens.local",
    },
    {
        "name": "Drainage & Sewerage",
        "code": "DRAINAGE",
        "description": "Blocked drains, waterlogging, open manholes, and sewage overflow.",
        "categories": ["Drainage Problem"],
        "email": "drainage@civiclens.local",
    },
    {
        "name": "Public Works & Infrastructure",
        "code": "INFRA",
        "description": "Damaged benches, bus stops, footbridges, railings, and civic buildings.",
        "categories": ["Damaged Public Infrastructure"],
        "email": "infra@civiclens.local",
    },
    {
        "name": "General Civic Cell",
        "code": "GENERAL",
        "description": "Miscellaneous civic issues requiring triage and routing.",
        "categories": ["Other"],
        "email": "general@civiclens.local",
    },
]


def _col(db: Optional[Database] = None):
    return (db if db is not None else get_db())[COLLECTION_NAME]


def seed_default_departments(db: Optional[Database] = None) -> int:
    """Insert default municipal departments if they do not already exist."""
    col = _col(db)
    inserted = 0
    now = datetime.now(timezone.utc)
    for dept in DEFAULT_DEPARTMENTS:
        if not col.find_one({"code": dept["code"]}):
            col.insert_one({**dept, "is_active": True, "created_at": now})
            inserted += 1
    return inserted


def list_departments(db: Optional[Database] = None) -> list[dict[str, Any]]:
    """Return all active departments sorted alphabetically."""
    return list(_col(db).find({"is_active": True}).sort("name", ASCENDING))


def find_department_by_id(
    dept_id: str | ObjectId,
    db: Optional[Database] = None,
) -> Optional[dict[str, Any]]:
    oid = ObjectId(dept_id) if not isinstance(dept_id, ObjectId) else dept_id
    return _col(db).find_one({"_id": oid})


def find_department_by_code(code: str, db: Optional[Database] = None) -> Optional[dict[str, Any]]:
    return _col(db).find_one({"code": code.strip().upper()})


def create_department(dept_doc: dict[str, Any], db: Optional[Database] = None) -> ObjectId:
    result = _col(db).insert_one(dept_doc)
    return result.inserted_id
