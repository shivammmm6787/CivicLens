"""
database/connection.py
----------------------
Manages the single shared MongoDB Atlas connection for CivicLens.

Why one shared client?
PyMongo's MongoClient maintains an internal connection pool. Creating a new
client on every HTTP request would waste memory and slow down the app.
Instead, we create one client and reuse it across requests.
"""

import os
from typing import Optional

import certifi
from dotenv import load_dotenv
from flask import current_app, has_app_context
from pymongo import MongoClient
from pymongo.database import Database
from pymongo.errors import PyMongoError

# Load environment variables from .env when running scripts standalone.
load_dotenv()

_client: Optional[MongoClient] = None
_client_uri: Optional[str] = None


def _get_config_value(key: str, default: str = "") -> str:
    """Read configuration from Flask app config when available, else os.environ."""
    if has_app_context() and key in current_app.config:
        return str(current_app.config.get(key) or default)
    return os.getenv(key, default)


def get_client(mongo_uri: Optional[str] = None) -> MongoClient:
    """Return the shared PyMongo MongoClient instance."""
    global _client, _client_uri

    uri = (mongo_uri or _get_config_value("MONGO_URI")).strip()
    if not uri:
        raise RuntimeError(
            "MONGO_URI is not configured. Add your MongoDB Atlas connection "
            "string to the .env file."
        )

    if _client is not None and _client_uri == uri:
        return _client

    # Build client options. On Windows, certifi prevents SSL handshake errors
    # when connecting to MongoDB Atlas (mongodb+srv://).
    client_kwargs = {
        "serverSelectionTimeoutMS": 8000,
        "connectTimeoutMS": 8000,
        "socketTimeoutMS": 15000,
        "retryWrites": True,
    }
    if uri.startswith("mongodb+srv://") or "tls=true" in uri.lower():
        client_kwargs["tlsCAFile"] = certifi.where()

    _client = MongoClient(uri, **client_kwargs)
    _client_uri = uri
    return _client


def get_db(database_name: Optional[str] = None) -> Database:
    """
    Return the active MongoDB database object.

    During automated tests, Flask app.extensions["db_override"] lets tests
    supply an isolated in-memory database without altering production code.
    """
    if has_app_context() and "db_override" in current_app.extensions:
        return current_app.extensions["db_override"]

    db_name = (database_name or _get_config_value("DATABASE_NAME", "civiclens")).strip()
    if not db_name:
        db_name = "civiclens"
    return get_client()[db_name]


def ping_database() -> tuple[bool, str]:
    """Check whether MongoDB is reachable and responding."""
    try:
        db = get_db()
        db.command("ping")
        return True, "MongoDB connection is healthy."
    except (PyMongoError, RuntimeError) as exc:
        return False, str(exc)


def close_client() -> None:
    """Close the shared MongoDB client cleanly (useful on shutdown/scripts)."""
    global _client, _client_uri
    if _client is not None:
        _client.close()
    _client = None
    _client_uri = None


if __name__ == "__main__":
    ok, message = ping_database()
    print(f"Database check: {'OK' if ok else 'FAILED'} - {message}")
