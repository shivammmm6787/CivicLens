# CivicLens – AI-Powered Smart Civic Issue Reporting Platform

CivicLens connects citizens with municipal authorities to report, track, and resolve civic issues (road potholes, garbage, water leakage, broken streetlights, drainage problems, and damaged public infrastructure).

## Tech Stack
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (Fetch API, DOM Manipulation), Leaflet.js + OpenStreetMap
- **Backend:** Python, Flask, Flask Blueprints, REST API, PyMongo, Werkzeug, Pillow
- **Database:** MongoDB Atlas (7 collections with indexes, validators, and TTL expiry)
- **AI:** **Gemma 4** via the Google Gemini API (`google-genai` SDK, backend-only)

## AI Integration (Gemma 4)

CivicLens uses **Gemma 4** (hosted through the Google Gemini API, e.g., `gemma-4-31b-it` / `gemma-4-26b-a4b-it`) to assist citizens when reporting civic issues:

- **Image & Issue Detection:** Analyses uploaded photographs and citizen descriptions on the backend (`backend/services/ai_service.py` / `backend/src/services/gemmaService.js`).
- **Auto-Fill & Triage:** Suggests the issue title, description, category, priority level, and responsible municipal department so citizens can review and submit faster.
- **Secure Backend-Only Calls:** Your `GEMINI_API_KEY` stays strictly on the server in `.env` and is never exposed to the frontend.
- **Graceful Fallback:** If the API key is missing or the hosted model is temporarily unavailable, the platform falls back safely so complaint submission still works.

Configure the model in `.env`:
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemma-4-31b-it
```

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
