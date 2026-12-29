# CivicLens – Project Overview & Beginner Learning Guide

## 1. Architecture
CivicLens uses a **3-tier client–server architecture**:
- **Frontend (`frontend/`)**: HTML5, CSS3, Vanilla JavaScript, Fetch API, DOM Manipulation, Leaflet.js + OpenStreetMap.
- **Backend (`backend/`)**: Python, Flask, Flask Blueprints, REST APIs, PyMongo, Werkzeug password hashing, Pillow image verification, Google Gemini API (`google-genai`).
- **Database (`database/`)**: MongoDB Atlas with 7 collections (`users`, `complaints`, `departments`, `complaint_updates`, `password_resets`, `notifications`, `sessions`).

## 2. How Data Flows (Example: Reporting a Complaint)
1. Citizen selects photo & map location in `frontend/pages/report-issue.html`.
2. `frontend/js/complaints.js` calls `CivicAPI.post("/api/complaints", formData)` in `api.js`.
3. `api.js` automatically attaches the session cookie (`credentials: "include"`) and `X-CSRF-Token`.
4. `backend/routes/complaint_routes.py` runs `@login_required` and `@csrf_required`.
5. `backend/services/complaint_service.py` validates text & coordinates, verifies image bytes with Pillow, saves the file with a random filename inside `storage/uploads/`, and generates `CL-YYYY-XXXXXX`.
6. `database/collections/complaints.py` inserts the document into MongoDB Atlas.
7. Flask returns JSON (`201 Created`), and the browser redirects to `complaint-details.html?id=CL-...`.

## 3. Running CivicLens Locally (Windows PowerShell)
1. Open `.env` and fill in `MONGO_URI`, `SECRET_KEY`, and optionally `GEMINI_API_KEY` and SMTP settings.
   - Generate `SECRET_KEY`:
     ```powershell
     .\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
     ```
2. Initialize MongoDB indexes, validators, and default departments:
   ```powershell
   .\venv\Scripts\python.exe -m backend.app --init-db
   ```
3. Create your first Admin account securely (no hardcoded passwords!):
   ```powershell
   .\venv\Scripts\python.exe -m backend.app --create-admin
   ```
4. Start the server:
   ```powershell
   .\venv\Scripts\python.exe -m backend.app
   ```
5. Open **`http://127.0.0.1:5000`** in your browser! (Flask serves both the frontend pages and `/api/*` endpoints from the same origin, or you can host `frontend/` separately on Live Server / Vercel.)

## 4. Running Automated Tests
```powershell
.\venv\Scripts\python.exe -m pytest -v
```

## 5. Key Interview Questions & Answers
- **Q: Why use Flask Blueprints?** Modularizes routes by domain (`auth`, `users`, `complaints`, `admin`, `ai`) instead of bloating one `app.py`.
- **Q: Why store session IDs hashed in MongoDB instead of using `localStorage`?** `HttpOnly` cookies cannot be stolen by XSS scripts, and hashing `sid` in MongoDB protects active sessions even if the DB is read.
- **Q: Why never call Gemini directly from JavaScript?** Browser code is public—anyone pressing F12 could steal `GEMINI_API_KEY`.
- **Q: How do you prevent fake image uploads?** Open actual bytes using Pillow (`Image.open().verify()`) rather than trusting only the `.jpg` extension, and save files with random hex filenames outside `frontend/`.
