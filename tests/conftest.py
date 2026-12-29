"""
tests/conftest.py
-----------------
Pytest fixtures with an isolated in-memory MongoDB-compatible test double.
This lets automated tests verify every Flask route, auth rule, CSRF token,
ownership check, and validation without touching your real MongoDB Atlas data.
"""

import copy
import re
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from bson import ObjectId
from pymongo.errors import DuplicateKeyError
from werkzeug.security import generate_password_hash

from backend.app import create_app
from backend.config import TestConfig
from database.collections.departments import seed_default_departments


def _get_nested(doc, key):
    return doc.get(key)


def _match_condition(val, cond):
    if isinstance(cond, dict):
        for op, target in cond.items():
            if op == "$in":
                if val not in target:
                    return False
            elif op == "$gte":
                if val is None or val < target:
                    return False
            elif op == "$lte":
                if val is None or val > target:
                    return False
            elif op == "$gt":
                if val is None:
                    return False
                a, b = val, target
                if isinstance(a, datetime) and isinstance(b, datetime):
                    if a.tzinfo is None:
                        a = a.replace(tzinfo=timezone.utc)
                    if b.tzinfo is None:
                        b = b.replace(tzinfo=timezone.utc)
                if not (a > b):
                    return False
            elif op == "$regex":
                flags = re.IGNORECASE if "i" in cond.get("$options", "") else 0
                if val is None or not re.search(target, str(val), flags):
                    return False
            elif op == "$options":
                continue
        return True
    return val == cond


def _matches(doc, query):
    for key, cond in (query or {}).items():
        if key == "$or":
            if not any(_matches(doc, sub) for sub in cond):
                return False
            continue
        if not _match_condition(_get_nested(doc, key), cond):
            return False
    return True


def _apply_projection(doc, projection):
    if not projection:
        return copy.deepcopy(doc)
    include_keys = [k for k, v in projection.items() if v == 1]
    exclude_keys = [k for k, v in projection.items() if v == 0]
    if include_keys:
        out = {"_id": copy.deepcopy(doc["_id"])}
        for k in include_keys:
            if k in doc:
                out[k] = copy.deepcopy(doc[k])
        return out
    out = copy.deepcopy(doc)
    for k in exclude_keys:
        out.pop(k, None)
    return out


class InMemoryCursor:
    def __init__(self, docs):
        self._docs = docs

    def sort(self, key, direction=1):
        reverse = direction < 0
        self._docs.sort(key=lambda d: (d.get(key) is None, d.get(key)), reverse=reverse)
        return self

    def skip(self, count):
        self._docs = self._docs[count:]
        return self

    def limit(self, count):
        self._docs = self._docs[:count]
        return self

    def __iter__(self):
        return iter(self._docs)


class InMemoryCollection:
    def __init__(self, unique_fields=()):
        self._docs = []
        self._unique_fields = tuple(unique_fields)

    def _check_unique(self, doc, ignore_id=None):
        for field in self._unique_fields:
            if field not in doc or doc[field] is None:
                continue
            for existing in self._docs:
                if ignore_id is not None and existing.get("_id") == ignore_id:
                    continue
                if existing.get(field) == doc[field]:
                    raise DuplicateKeyError(f"Duplicate value for unique field '{field}'")

    def insert_one(self, doc):
        stored = copy.deepcopy(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self._docs.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def find_one(self, query=None, projection=None):
        for doc in self._docs:
            if _matches(doc, query):
                return _apply_projection(doc, projection)
        return None

    def find(self, query=None, projection=None):
        matched = [_apply_projection(d, projection) for d in self._docs if _matches(d, query)]
        return InMemoryCursor(matched)

    def count_documents(self, query=None):
        return sum(1 for d in self._docs if _matches(d, query))

    def update_one(self, query, update, upsert=False):
        for doc in self._docs:
            if _matches(doc, query):
                if "$set" in update:
                    candidate = copy.deepcopy(doc)
                    candidate.update(copy.deepcopy(update["$set"]))
                    self._check_unique(candidate, ignore_id=doc.get("_id"))
                    doc.update(copy.deepcopy(update["$set"]))
                return SimpleNamespace(matched_count=1, modified_count=1)
        if upsert:
            new_doc = {}
            for k, v in (query or {}).items():
                if not isinstance(v, dict):
                    new_doc[k] = copy.deepcopy(v)
            if "$setOnInsert" in update:
                new_doc.update(copy.deepcopy(update["$setOnInsert"]))
            if "$set" in update:
                new_doc.update(copy.deepcopy(update["$set"]))
            if "_id" not in new_doc:
                new_doc["_id"] = ObjectId()
            self._docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    def update_many(self, query, update):
        count = 0
        for doc in self._docs:
            if _matches(doc, query):
                if "$set" in update:
                    doc.update(copy.deepcopy(update["$set"]))
                count += 1
        return SimpleNamespace(matched_count=count, modified_count=count)

    def delete_one(self, query):
        for idx, doc in enumerate(self._docs):
            if _matches(doc, query):
                del self._docs[idx]
                return SimpleNamespace(deleted_count=1)
        return SimpleNamespace(deleted_count=0)

    def delete_many(self, query):
        before = len(self._docs)
        self._docs = [d for d in self._docs if not _matches(d, query)]
        return SimpleNamespace(deleted_count=before - len(self._docs))


class InMemoryDB:
    def __init__(self):
        self._collections = {
            "users": InMemoryCollection(unique_fields=("email",)),
            "complaints": InMemoryCollection(unique_fields=("complaint_id",)),
            "departments": InMemoryCollection(unique_fields=("code", "name")),
            "complaint_updates": InMemoryCollection(),
            "password_resets": InMemoryCollection(unique_fields=("token_hash",)),
            "notifications": InMemoryCollection(),
            "sessions": InMemoryCollection(),
        }

    def __getitem__(self, name):
        return self._collections.setdefault(name, InMemoryCollection())

    def __getattr__(self, name):
        return self[name]

    def command(self, cmd):
        if cmd == "ping":
            return {"ok": 1}
        return {"ok": 1}


@pytest.fixture
def app(tmp_path):
    db = InMemoryDB()
    seed_default_departments(db)

    class LocalTestConfig(TestConfig):
        UPLOAD_FOLDER = str(tmp_path / "uploads")

    application = create_app(config_object=LocalTestConfig, db_override=db)
    application.extensions["test_db"] = db
    yield application


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def csrf_headers(client):
    res = client.get("/api/auth/csrf-token")
    token = res.get_json()["data"]["csrf_token"]
    return {"X-CSRF-Token": token}


@pytest.fixture
def seed_admin(app):
    db = app.extensions["test_db"]
    admin_doc = {
        "full_name": "Municipal Admin",
        "email": "admin@civiclens.test",
        "password_hash": generate_password_hash("AdminPass123", method="pbkdf2:sha256"),
        "phone": "",
        "address": "City Hall",
        "role": "admin",
        "is_active": True,
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
        "last_login_at": None,
    }
    res = db["users"].insert_one(admin_doc)
    admin_doc["_id"] = res.inserted_id
    return admin_doc
