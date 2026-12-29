# CivicLens – AI-Powered Smart Civic Issue Reporting Platform

CivicLens connects citizens with municipal authorities to report, track, and resolve civic issues (road potholes, garbage, water leakage, broken streetlights, drainage problems, and damaged public infrastructure).

## Tech Stack
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (Fetch API, DOM Manipulation), Leaflet.js + OpenStreetMap
- **Backend:** Python, Flask, Flask Blueprints, REST API, PyMongo, Werkzeug, Pillow
- **Database:** MongoDB Atlas (7 collections with indexes, validators, and TTL expiry)
- **AI:** Google Gemini API (`google-genai` SDK, backend-only)

## Quick Start (Windows PowerShell)

```powershell
# 1. Create & use virtual environment (use python -m pip if pip.exe is blocked by Windows policy)
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 2. Generate a strong SECRET_KEY and fill in .env
.\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"

# 3. Initialize MongoDB indexes, validators & default departments
.\venv\Scripts\python.exe -m backend.app --init-db

# 4. Create an admin account securely
.\venv\Scripts\python.exe -m backend.app --create-admin

# 5. Run the application
.\venv\Scripts\python.exe -m backend.app
```

Open **http://127.0.0.1:5000** in your browser.

## Run Automated Tests

```powershell
.\venv\Scripts\python.exe -m pytest -v
```

## Documentation
- [Project Overview & Learning Guide](docs/project-overview.md)
- [MongoDB Database Design](docs/database-design.md)
- [REST API Documentation](docs/api-documentation.md)
