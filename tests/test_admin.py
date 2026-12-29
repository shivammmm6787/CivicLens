"""
tests/test_admin.py
-------------------
Tests for admin-only RBAC, analytics, user management, and departments endpoints.
"""


def _register_citizen(client, csrf_headers, email, name="Test Citizen", password="Password@123"):
    return client.post(
        "/api/auth/register",
        json={"full_name": name, "email": email, "password": password},
        headers=csrf_headers,
    )


def test_health_endpoint(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.get_json()
    assert body["success"] is True
    assert "ai_configured" in body["data"]


def test_citizen_cannot_access_admin_endpoints(client, csrf_headers):
    _register_citizen(client, csrf_headers, "citizen@example.com")
    for path in ("/api/admin/complaints", "/api/admin/analytics", "/api/admin/users"):
        res = client.get(path)
        assert res.status_code == 403, f"Expected 403 for {path}, got {res.status_code}"


def test_admin_can_view_analytics_and_users(client, csrf_headers, seed_admin):
    _register_citizen(client, csrf_headers, "alice@example.com", name="Alice Citizen")
    client.post("/api/auth/logout", headers=csrf_headers)

    # Refresh CSRF token after logout
    token = client.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
    headers = {"X-CSRF-Token": token}
    login_res = client.post(
        "/api/auth/login",
        json={"email": "admin@civiclens.test", "password": "AdminPass123"},
        headers=headers,
    )
    assert login_res.status_code == 200

    analytics = client.get("/api/admin/analytics")
    assert analytics.status_code == 200
    assert analytics.get_json()["success"] is True

    users = client.get("/api/admin/users")
    assert users.status_code == 200
    emails = [u["email"] for u in users.get_json()["data"]["users"]]
    assert "alice@example.com" in emails


def test_admin_can_list_departments(client, csrf_headers, seed_admin):
    login_res = client.post(
        "/api/auth/login",
        json={"email": "admin@civiclens.test", "password": "AdminPass123"},
        headers=csrf_headers,
    )
    assert login_res.status_code == 200

    res = client.get("/api/admin/departments")
    assert res.status_code == 200
    data = res.get_json()["data"]["departments"]
    assert isinstance(data, list)
    assert len(data) > 0
