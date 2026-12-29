"""
tests/test_complaints.py
------------------------
Tests complaint creation (including real Pillow image validation), ownership
checks, admin-only RBAC, department assignment, status updates, and analytics.
"""

import io

from PIL import Image


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), color=(13, 148, 136))
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf.read()


def test_create_complaint_with_image_and_track(client, csrf_headers):
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Amit Rao", "email": "amit@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    token = reg.get_json()["data"]["csrf_token"]

    res = client.post(
        "/api/complaints",
        data={
            "title": "Deep pothole near metro gate",
            "description": "Large water-filled pothole causing traffic hazard daily.",
            "category": "Road Potholes",
            "priority": "high",
            "latitude": "28.6139",
            "longitude": "77.2090",
            "location_address": "Central Metro Gate 2",
            "image": (io.BytesIO(_make_png_bytes()), "pothole.png"),
        },
        content_type="multipart/form-data",
        headers={"X-CSRF-Token": token},
    )
    assert res.status_code == 201
    complaint = res.get_json()["data"]["complaint"]
    assert complaint["complaint_id"].startswith("CL-")
    assert complaint["image_url"] is not None

    # Citizen cannot access admin analytics.
    assert client.get("/api/admin/analytics").status_code == 403


def test_reject_fake_renamed_image(client, csrf_headers):
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Sara Khan", "email": "sara@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    token = reg.get_json()["data"]["csrf_token"]

    res = client.post(
        "/api/complaints",
        data={
            "title": "Broken streetlight on lane 4",
            "description": "Streetlight completely dark for the last four nights.",
            "category": "Broken Streetlight",
            "latitude": "28.62",
            "longitude": "77.21",
            "image": (io.BytesIO(b"not a real image script"), "evil.jpg"),
        },
        content_type="multipart/form-data",
        headers={"X-CSRF-Token": token},
    )
    assert res.status_code == 400


def test_admin_assign_department_and_update_status(client, csrf_headers, seed_admin):
    # 1. Citizen creates a complaint
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Kiran Nair", "email": "kiran@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    c_token = reg.get_json()["data"]["csrf_token"]
    created = client.post(
        "/api/complaints",
        json={
            "title": "Overflowing garbage bin",
            "description": "Uncollected waste near the community park entrance.",
            "category": "Garbage Problem",
            "latitude": 28.615,
            "longitude": 77.210,
        },
        headers={"X-CSRF-Token": c_token},
    )
    complaint_id = created.get_json()["data"]["complaint"]["complaint_id"]
    client.post("/api/auth/logout", headers={"X-CSRF-Token": c_token})

    # 2. Admin signs in
    fresh_csrf = client.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
    login_res = client.post(
        "/api/auth/login",
        json={"email": "admin@civiclens.test", "password": "AdminPass123"},
        headers={"X-CSRF-Token": fresh_csrf},
    )
    assert login_res.status_code == 200
    a_token = login_res.get_json()["data"]["csrf_token"]

    # 3. Assign department
    depts = client.get("/api/admin/departments").get_json()["data"]["departments"]
    sanitation_id = next(d["id"] for d in depts if d["code"] == "SANITATION")
    assign_res = client.put(
        f"/api/admin/complaints/{complaint_id}/assign",
        json={"department_id": sanitation_id, "note": "Dispatched morning truck."},
        headers={"X-CSRF-Token": a_token},
    )
    assert assign_res.status_code == 200
    assert assign_res.get_json()["data"]["complaint"]["status"] == "under_review"

    # 4. Resolve complaint
    status_res = client.put(
        f"/api/admin/complaints/{complaint_id}/status",
        json={"status": "resolved", "note": "Area cleaned."},
        headers={"X-CSRF-Token": a_token},
    )
    assert status_res.status_code == 200
    assert status_res.get_json()["data"]["complaint"]["status"] == "resolved"

    # 5. Analytics reflects resolution
    analytics = client.get("/api/admin/analytics").get_json()["data"]
    assert analytics["complaints"]["total"] == 1
    assert analytics["complaints"]["resolution_rate"] == 100.0
