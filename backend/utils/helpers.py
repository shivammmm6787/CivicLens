"""
backend/utils/helpers.py
------------------------
Shared helper utilities used across routes and services.
"""

import hashlib
import math
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from flask import Flask, jsonify
from pymongo.errors import PyMongoError
from werkzeug.exceptions import HTTPException


def utc_now() -> datetime:
    """Return the current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def iso_format(value: Any) -> str | None:
    """Safely convert datetime objects to ISO-8601 UTC strings for JSON."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return str(value) if value is not None else None


def hash_token(raw_token: str) -> str:
    """Hash sensitive one-time tokens (like password reset tokens) with SHA-256."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_complaint_id() -> str:
    """Generate a human-readable, collision-resistant complaint code."""
    year = utc_now().year
    # 3 random bytes -> 6 uppercase hex characters, e.g. CL-2026-A7F39C
    suffix = secrets.token_hex(3).upper()
    return f"CL-{year}-{suffix}"


def save_image_bytes(image_bytes: bytes, ext: str, upload_folder: str) -> str:
    """
    Save validated image bytes using a random filename so attackers cannot
    overwrite existing files or perform path-traversal attacks.
    Returns the stored filename (not the full server path).
    """
    target_dir = Path(upload_folder)
    target_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{secrets.token_hex(16)}.{ext}"
    file_path = target_dir / filename
    with open(file_path, "wb") as fh:
        fh.write(image_bytes)
    return filename


def delete_uploaded_image(filename: str | None, upload_folder: str) -> None:
    """Safely remove an uploaded image file if it exists inside upload_folder."""
    if not filename:
        return
    base = Path(upload_folder).resolve()
    # Path.name strips any directory components to prevent path traversal.
    target = (base / Path(filename).name).resolve()
    if target.parent == base and target.is_file():
        try:
            os.remove(target)
        except OSError:
            pass


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate distance in meters between two GPS coordinates."""
    earth_radius = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return earth_radius * (2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)))


def keyword_similarity(text_a: str, text_b: str) -> float:
    """Compute lightweight Jaccard word similarity between two texts (0.0..1.0)."""
    stop_words = {
        "the", "and", "for", "with", "this", "that", "near", "from", "have",
        "has", "are", "was", "were", "very", "there", "issue", "problem", "road",
    }

    def _tokens(text: str) -> set[str]:
        cleaned = "".join(ch.lower() if ch.isalnum() else " " for ch in (text or ""))
        return {w for w in cleaned.split() if len(w) > 2 and w not in stop_words}

    set_a = _tokens(text_a)
    set_b = _tokens(text_b)
    if not set_a or not set_b:
        return 0.0
    return len(set_a & set_b) / len(set_a | set_b)


def api_success(data: Any = None, message: str = "OK", status_code: int = 200):
    """Consistent JSON envelope for successful API responses."""
    payload: dict[str, Any] = {"success": True, "message": message}
    if data is not None:
        payload["data"] = data
    return jsonify(payload), status_code


def api_error(message: str, status_code: int = 400, errors: dict[str, Any] | None = None):
    """Consistent JSON envelope for error API responses."""
    payload: dict[str, Any] = {"success": False, "message": message}
    if errors:
        payload["errors"] = errors
    return jsonify(payload), status_code


def register_error_handlers(app: Flask) -> None:
    """Register clean JSON error handlers so API clients never see raw HTML tracebacks."""

    @app.errorhandler(413)
    def handle_too_large(_exc):
        return api_error("Uploaded file is too large. Maximum size is 5 MB.", 413)

    @app.errorhandler(HTTPException)
    def handle_http_exception(exc: HTTPException):
        return api_error(exc.description or exc.name, exc.code or 500)

    @app.errorhandler(PyMongoError)
    def handle_db_error(_exc: PyMongoError):
        return api_error(
            "Database service is temporarily unavailable. Check your MongoDB Atlas connection.",
            503,
        )

    @app.errorhandler(Exception)
    def handle_unexpected_error(exc: Exception):
        app.logger.exception("Unhandled server error: %s", exc)
        return api_error("An unexpected internal server error occurred.", 500)
