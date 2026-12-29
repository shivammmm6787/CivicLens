"""
tests/test_ai.py
----------------
Tests for Gemma 4 AI endpoints (/api/ai/*) with mocked model calls.
"""

from types import SimpleNamespace


def _register_and_login(client, csrf_headers, email):
    return client.post(
        "/api/auth/register",
        json={"full_name": "AI Tester", "email": email, "password": "Password@123"},
        headers=csrf_headers,
    )


def test_ai_classify_requires_auth(client, csrf_headers):
    res = client.post(
        "/api/ai/classify-complaint",
        json={"title": "Pothole", "description": "Big pothole near school"},
        headers=csrf_headers,
    )
    assert res.status_code == 401


def test_ai_classify_validates_payload(client, csrf_headers):
    reg = _register_and_login(client, csrf_headers, "aiuser@example.com")
    headers = {"X-CSRF-Token": reg.get_json()["data"]["csrf_token"]}
    res = client.post(
        "/api/ai/classify-complaint",
        json={"title": "", "description": ""},
        headers=headers,
    )
    assert res.status_code == 400


def test_ai_classify_returns_normalized_suggestion(client, csrf_headers, monkeypatch):
    reg = _register_and_login(client, csrf_headers, "aiuser2@example.com")
    headers = {"X-CSRF-Token": reg.get_json()["data"]["csrf_token"]}

    class FakeModels:
        def generate_content(self, model, contents):
            return SimpleNamespace(
                text='{"issue_detected": true, "title": "Deep pothole on Main Road", '
                '"category": "Road Potholes", "description": "Large pothole causing traffic risk.", '
                '"priority": "high", "confidence": 0.92, "reasoning": "Hazard to two-wheelers."}'
            )

    class FakeClient:
        models = FakeModels()

    monkeypatch.setattr("backend.services.ai_service._get_gemini_client", lambda: FakeClient())

    res = client.post(
        "/api/ai/classify-complaint",
        json={"title": "Pothole", "description": "Large deep pothole on Main Road near bus stop."},
        headers=headers,
    )
    assert res.status_code == 200
    data = res.get_json()["data"]["suggestion"]
    assert data["category"] == "Road Potholes"
    assert data["priority"] == "high"
    assert data["is_suggestion_only"] is True
    assert 0.0 <= data["confidence"] <= 1.0
