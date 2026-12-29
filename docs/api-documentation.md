# CivicLens – REST API Documentation

Base URL (local): `http://127.0.0.1:5000`

All responses use a consistent JSON envelope:
```json
{ "success": true, "message": "...", "data": { ... } }
```

**Security Note:** Every state-changing request (`POST`, `PUT`, `DELETE`) requires:
1. Session cookie (`civiclens_session`) — sent automatically by browsers & Postman cookie jar.
2. Header `X-CSRF-Token: <token>` fetched from `GET /api/auth/csrf-token`.

## Health
- `GET /api/health` — Checks server, MongoDB connection, Gemini & SMTP configuration status.

## Authentication (`/api/auth`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/auth/csrf-token` | Public | Returns CSRF token tied to session |
| `POST` | `/api/auth/register` | Public + CSRF | Registers citizen (`role` forced to `citizen`) |
| `POST` | `/api/auth/login` | Public + CSRF | Authenticates user, rotates session ID |
| `POST` | `/api/auth/logout` | Public + CSRF | Clears server-side session |
| `POST` | `/api/auth/forgot-password` | Public + CSRF | Sends single-use 30-min reset link |
| `POST` | `/api/auth/reset-password` | Public + CSRF | Resets password, revokes all sessions |
| `GET` | `/api/auth/me` | Login | Returns logged-in user + CSRF token |

## Users (`/api/users`)
- `GET /api/users/profile` — Current user's profile
- `PUT /api/users/profile` — Update `full_name`, `phone`, `address` (role cannot be changed)
- `PUT /api/users/password` — Change password with `current_password` verification
- `GET /api/users/stats` — Citizen complaint counts + unread notifications
- `GET /api/users/notifications` — List notifications
- `PUT /api/users/notifications/:id/read` — Mark one read
- `PUT /api/users/notifications/read-all` — Mark all read

## Complaints (`/api/complaints`)
- `GET /api/complaints/departments` — List municipal departments
- `GET /api/complaints/public-map` — Anonymized complaint coordinates for landing map
- `GET /api/complaints/uploads/:filename` — Authenticated owner/admin image viewer
- `POST /api/complaints` — Create complaint (`multipart/form-data` with optional `image` or JSON)
- `GET /api/complaints` — List logged-in citizen's complaints (supports `search`, `category`, `status`, `page`, `limit`)
- `GET /api/complaints/:id` — Complaint detail + timeline (accepts ObjectId or `CL-YYYY-XXXXXX`)
- `PUT /api/complaints/:id` — Update pending own complaint (or admin)
- `DELETE /api/complaints/:id` — Delete pending own complaint (or admin)

## Admin (`/api/admin`) — Strict Admin Role Required
- `GET /api/admin/complaints` — All complaints with filters
- `PUT /api/admin/complaints/:id/status` — Change status, priority, and add note
- `PUT /api/admin/complaints/:id/assign` — Assign municipal department
- `GET /api/admin/analytics` — Totals, resolution rate, category/status/priority/month breakdowns
- `GET /api/admin/users` — List accounts
- `PUT /api/admin/users/:id/status` — Activate/deactivate user account
- `GET /api/admin/departments` / `POST /api/admin/departments` — Manage departments

## AI (`/api/ai`) — Backend-only Google Gemini Integration
- `POST /api/ai/analyze-image` — Multipart image (`image`, optional `latitude`, `longitude`, `hint`)
- `POST /api/ai/classify-complaint` — JSON `{ title, description, latitude?, longitude? }`

## Testing in Postman
1. `GET http://127.0.0.1:5000/api/auth/csrf-token` → Copy `data.csrf_token`.
2. Add header `X-CSRF-Token: <token>` to every `POST`/`PUT`/`DELETE` request.
3. Postman stores the `civiclens_session` cookie automatically across requests!
