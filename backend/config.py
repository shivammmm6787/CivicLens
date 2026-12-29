"""
backend/config.py
-----------------
Centralized configuration for the CivicLens Flask backend.

All secrets and environment-specific settings are read from environment
variables (loaded from .env via python-dotenv). Never hardcode credentials here.
"""

import os
import secrets
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _parse_origins(raw: str) -> list[str]:
    """Parse comma-separated allowed CORS origins from FRONTEND_URL."""
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    # Ensure both common local static-server ports work seamlessly in dev.
    defaults = ["http://127.0.0.1:5500", "http://localhost:5500", "http://127.0.0.1:5000"]
    if not origins:
        return defaults
    return origins


class Config:
    """Base configuration shared by development, production, and tests."""

    ENV = os.getenv("FLASK_ENV", "development").lower()
    IS_PRODUCTION = ENV == "production"
    DEBUG = not IS_PRODUCTION
    TESTING = False

    # If SECRET_KEY is missing in local dev, generate a random per-run key so
    # the app never ships with a hardcoded weak key like "dev-secret".
    SECRET_KEY = os.getenv("SECRET_KEY") or secrets.token_hex(32)

    # Database
    MONGO_URI = os.getenv("MONGO_URI", "")
    DATABASE_NAME = os.getenv("DATABASE_NAME", "civiclens")

    # External services (Google Gemma 4 via google-genai SDK)
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY", "")
    GEMMA_MODEL = os.getenv("GEMMA_MODEL") or os.getenv("GEMINI_MODEL") or "gemma-4-31b-it"
    GEMINI_MODEL = GEMMA_MODEL

    MAIL_SERVER = os.getenv("MAIL_SERVER", "")
    MAIL_PORT = int(os.getenv("MAIL_PORT", "587") or 587)
    MAIL_USERNAME = os.getenv("MAIL_USERNAME", "")
    MAIL_PASSWORD = os.getenv("MAIL_PASSWORD", "")
    MAIL_FROM = os.getenv("MAIL_FROM", "") or os.getenv("MAIL_USERNAME", "no-reply@civiclens.local")

    # Frontend & CORS
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://127.0.0.1:5500").split(",")[0].strip().rstrip("/")
    CORS_ORIGINS = _parse_origins(os.getenv("FRONTEND_URL", "http://127.0.0.1:5500"))

    # Server-side sessions & cookies
    SESSION_COOKIE_NAME = "civiclens_session"
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SECURE = IS_PRODUCTION
    SESSION_COOKIE_SAMESITE = "None" if IS_PRODUCTION else "Lax"
    SESSION_COOKIE_PATH = "/"
    PERMANENT_SESSION_LIFETIME = timedelta(days=7)

    # Security settings
    PASSWORD_RESET_MINUTES = 30
    MIN_PASSWORD_LENGTH = 8

    # File uploads (saved strictly outside frontend/ web root)
    UPLOAD_FOLDER = str(BASE_DIR / "storage" / "uploads")
    FRONTEND_FOLDER = str(BASE_DIR / "frontend")
    MAX_CONTENT_LENGTH = 6 * 1024 * 1024  # 6 MB request limit
    MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB image limit
    ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}


class TestConfig(Config):
    """Isolated configuration used by pytest."""

    ENV = "testing"
    IS_PRODUCTION = False
    DEBUG = False
    TESTING = True
    SECRET_KEY = "test-only-ephemeral-secret-key-not-for-production"
    SESSION_COOKIE_SECURE = False
    SESSION_COOKIE_SAMESITE = "Lax"
