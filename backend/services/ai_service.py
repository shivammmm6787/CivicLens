"""
backend/services/ai_service.py
------------------------------
Integrates the official Google Gemini API (`google-genai` SDK) strictly on
the Python backend so GEMINI_API_KEY is never exposed to the browser.

Features:
1. Image analysis: identifies civic issue, suggests title, category,
   description, and priority as reviewable JSON suggestions.
2. Text classification: categorizes and prioritizes complaint text.
3. Duplicate detection: combines AI suggestions with nearby MongoDB lookup.
"""

import json
import re
from typing import Any, Optional

from flask import current_app

from backend.services.complaint_service import find_possible_duplicates
from backend.utils.validators import ALLOWED_CATEGORIES, ALLOWED_PRIORITIES


def _get_gemini_client():
    api_key = (current_app.config.get("GEMINI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is not configured. Add your Google Gemini API key to the backend .env file."
        )
    from google import genai

    return genai.Client(api_key=api_key)


FALLBACK_GEMMA_MODELS = ("gemma-4-31b-it", "gemma-4-26b-a4b-it")


def _generate_with_fallback(client, contents):
    """Try the configured Gemma 4 model, falling back to sibling Gemma 4 on 503/429."""
    primary = current_app.config.get("GEMMA_MODEL", "gemma-4-31b-it")
    models_to_try = [primary] + [m for m in FALLBACK_GEMMA_MODELS if m != primary]
    last_exc = None
    for idx, model_name in enumerate(models_to_try):
        try:
            return client.models.generate_content(model=model_name, contents=contents)
        except Exception as exc:
            last_exc = exc
            msg = str(exc).upper()
            is_retryable = any(k in msg for k in ("503", "UNAVAILABLE", "429", "OVERLOADED", "RESOURCE_EXHAUSTED"))
            if not is_retryable or idx == len(models_to_try) - 1:
                raise
            current_app.logger.warning("Gemma 4 model %s unavailable (%s); trying fallback.", model_name, exc)
    raise last_exc


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse JSON cleanly even if the model wraps it in markdown fences."""
    cleaned = (raw_text or "").strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if match:
            try:
                parsed = json.loads(match.group(0))
                return parsed if isinstance(parsed, dict) else {}
            except json.JSONDecodeError:
                pass
    return {}


def _normalize_ai_suggestion(data: dict[str, Any]) -> dict[str, Any]:
    """Clamp Gemini's suggested enums to CivicLens's supported values."""
    raw_cat = str(data.get("category", "Other")).strip()
    category = raw_cat if raw_cat in ALLOWED_CATEGORIES else "Other"

    raw_pr = str(data.get("priority", "medium")).strip().lower()
    priority = raw_pr if raw_pr in ALLOWED_PRIORITIES else "medium"

    confidence_raw = data.get("confidence", 0.7)
    try:
        confidence = max(0.0, min(1.0, float(confidence_raw)))
    except (TypeError, ValueError):
        confidence = 0.7

    return {
        "issue_detected": bool(data.get("issue_detected", True)),
        "title": str(data.get("title", "")).strip()[:120],
        "category": category,
        "description": str(data.get("description", "")).strip()[:1500],
        "priority": priority,
        "confidence": round(confidence, 2),
        "reasoning": str(data.get("reasoning", "")).strip()[:400],
        "is_suggestion_only": True,
    }


def analyze_civic_image(
    image_bytes: bytes,
    ext: str,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    user_hint: str = "",
) -> dict[str, Any]:
    """Send an uploaded civic-issue image to Gemini and return structured suggestions."""
    from google.genai import types

    mime_map = {
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "png": "image/png",
        "webp": "image/webp",
    }
    mime_type = mime_map.get(ext.lower(), "image/jpeg")

    categories_text = ", ".join(ALLOWED_CATEGORIES)
    priorities_text = ", ".join(ALLOWED_PRIORITIES)

    prompt = f"""You are a smart-city civic issue inspector for CivicLens.
Analyze the attached photograph carefully.
Citizen context hint (may be empty): "{user_hint[:300]}"

Return ONLY a valid JSON object (no markdown fences, no extra prose) with these exact keys:
- "issue_detected": boolean (true if a real civic/municipal issue is visible)
- "title": concise 4-9 word complaint title
- "category": MUST be one of [{categories_text}]
- "description": clear 2-3 sentence objective municipal complaint description describing visible condition and safety impact
- "priority": MUST be one of [{priorities_text}] (critical = immediate danger to life/major flooding/open manhole, high = severe safety hazard or major leak, medium = noticeable civic nuisance, low = minor cosmetic issue)
- "confidence": number between 0.0 and 1.0
- "reasoning": brief 1-sentence reason for your category and priority suggestion
"""

    client = _get_gemini_client()
    response = _generate_with_fallback(
        client,
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
            prompt,
        ],
    )

    parsed = _extract_json_object(getattr(response, "text", ""))
    if not parsed:
        raise ValueError("Gemini returned an unreadable response. Please try again or enter details manually.")

    suggestion = _normalize_ai_suggestion(parsed)

    duplicates = []
    if latitude is not None and longitude is not None:
        duplicates = find_possible_duplicates(
            title=suggestion["title"],
            description=suggestion["description"],
            category=suggestion["category"],
            latitude=latitude,
            longitude=longitude,
        )

    suggestion["possible_duplicates"] = duplicates
    return suggestion


def classify_complaint_text(
    title: str,
    description: str,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
) -> dict[str, Any]:
    """Classify a text complaint with Gemini and check nearby duplicate complaints."""
    categories_text = ", ".join(ALLOWED_CATEGORIES)
    priorities_text = ", ".join(ALLOWED_PRIORITIES)

    prompt = f"""You are a municipal triage assistant for CivicLens.
Review the citizen complaint below and return ONLY valid JSON (no markdown fences):

Title: "{title[:200]}"
Description: "{description[:2000]}"

Exact JSON keys:
- "issue_detected": true
- "title": improved concise title (4-9 words)
- "category": MUST be one of [{categories_text}]
- "description": keep or slightly refine into clear 2-3 sentence report
- "priority": MUST be one of [{priorities_text}]
- "confidence": number between 0.0 and 1.0
- "reasoning": brief 1-sentence triage justification
"""

    client = _get_gemini_client()
    response = _generate_with_fallback(client, contents=prompt)
    parsed = _extract_json_object(getattr(response, "text", ""))
    if not parsed:
        raise ValueError("Gemini returned an unreadable classification response.")

    suggestion = _normalize_ai_suggestion(parsed)

    duplicates = []
    if latitude is not None and longitude is not None:
        duplicates = find_possible_duplicates(
            title=title or suggestion["title"],
            description=description or suggestion["description"],
            category=suggestion["category"],
            latitude=latitude,
            longitude=longitude,
        )

    suggestion["possible_duplicates"] = duplicates
    return suggestion
