"""
tests/test_auth.py
------------------
Tests registration, duplicate email prevention, role-escalation defense,
password hashing, CSRF protection, login, logout, and forgot/reset password.
"""

from datetime import datetime, timedelta, timezone

from backend.utils.helpers import hash_token


def test_register_forces_citizen_role_and_hashes_password(client, csrf_headers, app):
    res = client.post(
        "/api/auth/register",
        json={
            "full_name": "Priya Patel",
            "email": "priya@example.com",
            "password": "Password123",
            "role": "admin",  # Attempted privilege escalation!
        },
        headers=csrf_headers,
    )
    assert res.status_code == 201
    user = res.get_json()["data"]["user"]
    assert user["role"] == "citizen"
    assert "password_hash" not in user

    stored = app.extensions["test_db"]["users"].find_one({"email": "priya@example.com"})
    assert stored["password_hash"] != "Password123"
    assert stored["password_hash"].startswith("pbkdf2:sha256")


def test_duplicate_email_rejected(client, csrf_headers):
    payload = {
        "full_name": "Test User",
        "email": "dup@example.com",
        "password": "Password123",
    }
    assert client.post("/api/auth/register", json=payload, headers=csrf_headers).status_code == 201
    client.post("/api/auth/logout", headers=csrf_headers)

    fresh = client.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
    dup_res = client.post("/api/auth/register", json=payload, headers={"X-CSRF-Token": fresh})
    assert dup_res.status_code == 409


def test_csrf_required_on_mutating_endpoints(client):
    res = client.post("/api/auth/login", json={"email": "a@b.com", "password": "Password123"})
    assert res.status_code == 403


def test_login_logout_and_me_flow(client, csrf_headers):
    client.post(
        "/api/auth/register",
        json={"full_name": "Rohan Verma", "email": "rohan@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    me_res = client.get("/api/auth/me")
    assert me_res.status_code == 200
    assert me_res.get_json()["data"]["user"]["email"] == "rohan@example.com"

    token = me_res.get_json()["data"]["csrf_token"]
    assert client.post("/api/auth/logout", headers={"X-CSRF-Token": token}).status_code == 200
    assert client.get("/api/auth/me").status_code == 401


def test_reset_password_token_is_single_use(client, csrf_headers, app):
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Neha Singh", "email": "neha@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    user_id = app.extensions["test_db"]["users"].find_one({"email": "neha@example.com"})["_id"]
    token = reg.get_json()["data"]["csrf_token"]
    client.post("/api/auth/logout", headers={"X-CSRF-Token": token})

    raw_reset = "a-very-secure-random-reset-token-123456"
    app.extensions["test_db"]["password_resets"].insert_one(
        {
            "user_id": user_id,
            "token_hash": hash_token(raw_reset),
            "expires_at": datetime.now(timezone.utc) + timedelta(minutes=30),
            "used": False,
            "created_at": datetime.now(timezone.utc),
        }
    )

    csrf = client.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
    ok_res = client.post(
        "/api/auth/reset-password",
        json={"token": raw_reset, "new_password": "NewPassword456"},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok_res.status_code == 200

    # Reusing the same token must fail.
    reuse_res = client.post(
        "/api/auth/reset-password",
        json={"token": raw_reset, "new_password": "AnotherPassword789"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reuse_res.status_code == 400
