"""
tests/test_users.py
-------------------
Tests profile updates, self-role tampering defense, password change, and stats.
"""


def test_profile_update_cannot_escalate_role(client, csrf_headers):
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Citizen One", "email": "c1@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    token = reg.get_json()["data"]["csrf_token"]

    res = client.put(
        "/api/users/profile",
        json={"full_name": "Citizen Updated", "phone": "9876543210", "role": "admin"},
        headers={"X-CSRF-Token": token},
    )
    assert res.status_code == 200
    user = res.get_json()["data"]["user"]
    assert user["full_name"] == "Citizen Updated"
    assert user["role"] == "citizen"


def test_change_password_requires_current_password(client, csrf_headers):
    reg = client.post(
        "/api/auth/register",
        json={"full_name": "Citizen Two", "email": "c2@example.com", "password": "Password123"},
        headers=csrf_headers,
    )
    token = reg.get_json()["data"]["csrf_token"]

    bad = client.put(
        "/api/users/password",
        json={"current_password": "WrongPassword1", "new_password": "NewPassword123"},
        headers={"X-CSRF-Token": token},
    )
    assert bad.status_code == 400

    good = client.put(
        "/api/users/password",
        json={"current_password": "Password123", "new_password": "NewPassword123"},
        headers={"X-CSRF-Token": token},
    )
    assert good.status_code == 200
