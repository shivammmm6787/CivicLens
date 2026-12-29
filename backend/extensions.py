"""
backend/extensions.py
---------------------
Initializes shared Flask extensions:
1. CORS (Cross-Origin Resource Sharing) configured for credentialed cookies.
2. MongoSessionInterface: a transparent, custom server-side session store
   backed by MongoDB's `sessions` collection.

How our server-side session works:
- Browser receives a random session ID (`sid`) in an HttpOnly cookie.
- MongoDB stores ONLY the SHA-256 hash of `sid` as `_id` (so even a database
  read leak cannot steal active sessions).
- All session data (like `user_id` and `csrf_token`) stays on the server.
"""

import hashlib
import secrets
from datetime import datetime, timezone
from typing import Any, Optional

from flask import Flask, Request, Response
from flask.sessions import SessionInterface, SessionMixin
from flask_cors import CORS
from pymongo.errors import PyMongoError
from werkzeug.datastructures import CallbackDict

from database.connection import get_db


def hash_session_id(raw_sid: str) -> str:
    """Hash a raw cookie session ID with SHA-256 before storing/querying MongoDB."""
    return hashlib.sha256(raw_sid.encode("utf-8")).hexdigest()


class MongoSession(CallbackDict, SessionMixin):
    """Dictionary-like session object that tracks whether data was modified."""

    def __init__(self, initial: Optional[dict[str, Any]] = None, sid: Optional[str] = None, new: bool = False):
        def _on_update(_self):
            self.modified = True

        super().__init__(initial or {}, _on_update)
        self.sid = sid
        self.new = new
        self.modified = False
        self.permanent = True


class MongoSessionInterface(SessionInterface):
    """Stores Flask session dictionaries securely inside MongoDB."""

    def _get_collection(self):
        return get_db()["sessions"]

    def open_session(self, app: Flask, request: Request) -> MongoSession:
        raw_sid = request.cookies.get(app.config["SESSION_COOKIE_NAME"])
        if not raw_sid:
            return MongoSession(sid=secrets.token_urlsafe(32), new=True)

        sid_hash = hash_session_id(raw_sid)
        try:
            doc = self._get_collection().find_one({"_id": sid_hash})
        except (PyMongoError, RuntimeError):
            # Fail gracefully if DB is not yet configured or temporarily unreachable.
            return MongoSession(sid=secrets.token_urlsafe(32), new=True)

        if not doc:
            return MongoSession(sid=secrets.token_urlsafe(32), new=True)

        expires_at = doc.get("expires_at")
        now = datetime.now(timezone.utc)
        if expires_at is not None:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at <= now:
                try:
                    self._get_collection().delete_one({"_id": sid_hash})
                except (PyMongoError, RuntimeError):
                    pass
                return MongoSession(sid=secrets.token_urlsafe(32), new=True)

        return MongoSession(initial=dict(doc.get("data", {})), sid=raw_sid, new=False)

    def save_session(self, app: Flask, session: MongoSession, response: Response) -> None:
        cookie_name = app.config["SESSION_COOKIE_NAME"]
        domain = self.get_cookie_domain(app)
        path = app.config.get("SESSION_COOKIE_PATH", "/")

        # If session was cleared (e.g., logout), remove it from MongoDB & expire cookie.
        if not session:
            if getattr(session, "sid", None) and not session.new:
                try:
                    self._get_collection().delete_one({"_id": hash_session_id(session.sid)})
                except (PyMongoError, RuntimeError):
                    pass
            if not session.new or request_has_cookie(cookie_name, session):
                response.delete_cookie(
                    cookie_name,
                    domain=domain,
                    path=path,
                    httponly=True,
                    samesite=app.config.get("SESSION_COOKIE_SAMESITE", "Lax"),
                    secure=app.config.get("SESSION_COOKIE_SECURE", False),
                )
            return

        if not session.modified and not session.new:
            return

        sid = session.sid or secrets.token_urlsafe(32)
        session.sid = sid
        sid_hash = hash_session_id(sid)
        lifetime = app.permanent_session_lifetime
        now = datetime.now(timezone.utc)
        expires_at = now + lifetime

        data = dict(session)
        user_id = data.get("user_id")

        try:
            self._get_collection().update_one(
                {"_id": sid_hash},
                {
                    "$set": {
                        "data": data,
                        "user_id": user_id,
                        "updated_at": now,
                        "expires_at": expires_at,
                    },
                    "$setOnInsert": {"created_at": now},
                },
                upsert=True,
            )
        except (PyMongoError, RuntimeError):
            # Avoid crashing static pages or /api/health if MongoDB isn't configured yet.
            return

        response.set_cookie(
            cookie_name,
            sid,
            expires=expires_at,
            httponly=app.config.get("SESSION_COOKIE_HTTPONLY", True),
            secure=app.config.get("SESSION_COOKIE_SECURE", False),
            samesite=app.config.get("SESSION_COOKIE_SAMESITE", "Lax"),
            domain=domain,
            path=path,
        )


def request_has_cookie(cookie_name: str, session: MongoSession) -> bool:
    """Helper indicating whether an existing session record should clear the cookie."""
    return getattr(session, "modified", False) and not getattr(session, "new", True)


def delete_all_user_sessions(user_id: str) -> int:
    """Force-logout a user across all devices (used after password reset/change)."""
    try:
        result = get_db()["sessions"].delete_many({"user_id": str(user_id)})
        return result.deleted_count
    except PyMongoError:
        return 0


def init_cors(app: Flask) -> None:
    """Configure CORS so only trusted frontend origins can send cookies & CSRF headers."""
    CORS(
        app,
        resources={r"/api/*": {"origins": app.config["CORS_ORIGINS"]}},
        supports_credentials=True,
        allow_headers=["Content-Type", "X-CSRF-Token"],
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        max_age=600,
    )
