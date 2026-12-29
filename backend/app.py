"""
backend/app.py
--------------
Main Flask application factory and entrypoint for CivicLens.

Run the server locally (from the CivicLens root folder):
    .\\venv\\Scripts\\python.exe -m backend.app

Useful setup commands:
    .\\venv\\Scripts\\python.exe -m backend.app --init-db
    .\\venv\\Scripts\\python.exe -m backend.app --create-admin
"""

import argparse
import getpass
import logging
from pathlib import Path

from flask import Flask, send_from_directory
from werkzeug.security import generate_password_hash

from backend.config import Config
from backend.extensions import MongoSessionInterface, init_cors
from backend.models.user import build_user_document
from backend.routes.admin_routes import admin_bp
from backend.routes.ai_routes import ai_bp
from backend.routes.auth_routes import auth_bp
from backend.routes.complaint_routes import complaint_bp
from backend.routes.user_routes import user_bp
from backend.utils.helpers import api_success, register_error_handlers
from backend.utils.validators import is_valid_email, normalize_email, validate_password_strength
from database.collections.users import create_user, find_user_by_email, update_user
from database.connection import ping_database
from database.indexes import ensure_indexes


def create_app(config_object=Config, db_override=None) -> Flask:
    """Create and configure a CivicLens Flask app instance."""
    app = Flask(__name__, static_folder=None)
    app.config.from_object(config_object)

    # Ensure upload directory exists.
    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)

    # Optional test DB injection (used only by pytest).
    if db_override is not None:
        app.extensions["db_override"] = db_override

    # Logging
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    # Server-side MongoDB sessions & CORS
    app.session_interface = MongoSessionInterface()
    init_cors(app)

    # Register API Blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(user_bp)
    app.register_blueprint(complaint_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(ai_bp)

    # Register clean JSON error handlers
    register_error_handlers(app)

    # Security response headers
    @app.after_request
    def add_security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(self)"
        return response

    # Health check endpoint
    @app.get("/api/health")
    def health_check():
        db_ok, db_msg = ping_database()
        return api_success(
            {
                "status": "healthy" if db_ok else "degraded",
                "database": {"connected": db_ok, "message": db_msg},
                "ai_configured": bool((app.config.get("GEMINI_API_KEY") or "").strip()),
                "email_configured": bool((app.config.get("MAIL_SERVER") or "").strip()),
                "environment": app.config.get("ENV", "development"),
            },
            "CivicLens API is running.",
            200,
        )

    # Serve frontend files conveniently when running directly on port 5000.
    frontend_dir = Path(app.config["FRONTEND_FOLDER"])

    @app.get("/")
    def serve_index():
        return send_from_directory(frontend_dir, "index.html")

    @app.get("/<path:asset_path>")
    def serve_frontend(asset_path: str):
        if asset_path.startswith("api/"):
            return {"success": False, "message": "API endpoint not found."}, 404
        target = (frontend_dir / asset_path).resolve()
        if target.is_file() and frontend_dir.resolve() in target.parents:
            return send_from_directory(frontend_dir, asset_path)
        return send_from_directory(frontend_dir, "index.html")

    return app


def _create_admin_interactive(app: Flask) -> None:
    """Secure CLI helper to create or promote an administrator account."""
    with app.app_context():
        ensure_indexes()
        print("\n=== CivicLens Admin Account Setup ===")
        full_name = input("Admin full name: ").strip()
        email = normalize_email(input("Admin email: "))
        if len(full_name) < 2 or not is_valid_email(email):
            print("Error: Valid name and email are required.")
            return

        existing = find_user_by_email(email)
        if existing:
            choice = input("User already exists. Promote to admin? (y/N): ").strip().lower()
            if choice == "y":
                update_user(existing["_id"], {"role": "admin", "is_active": True})
                print(f"Promoted {email} to admin.")
            return

        password = getpass.getpass("Admin password (min 8 chars, letter + digit): ")
        ok_pw, pw_err = validate_password_strength(password)
        if not ok_pw:
            print(f"Error: {pw_err}")
            return

        pw_hash = generate_password_hash(password, method="pbkdf2:sha256", salt_length=16)
        doc = build_user_document(
            full_name=full_name,
            email=email,
            password_hash=pw_hash,
            role="admin",
        )
        create_user(doc)
        print(f"Admin account created successfully for {email}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="CivicLens Flask Backend")
    parser.add_argument("--init-db", action="store_true", help="Create MongoDB indexes, validators, and seed departments")
    parser.add_argument("--create-admin", action="store_true", help="Interactively create or promote an admin user")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5000)
    args = parser.parse_args()

    application = create_app()

    if args.init_db:
        with application.app_context():
            ensure_indexes()
            print("Database indexes, validators, and default departments initialized.")
    elif args.create_admin:
        _create_admin_interactive(application)
    else:
        print(f"Starting CivicLens at http://{args.host}:{args.port}")
        application.run(
            host=args.host,
            port=args.port,
            debug=application.config["DEBUG"],
        )
