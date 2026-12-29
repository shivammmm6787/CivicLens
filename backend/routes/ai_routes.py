"""
backend/routes/ai_routes.py
---------------------------
Google Gemini AI REST API Blueprint (`/api/ai`).
Always requires authentication + CSRF, and treats Gemini outputs strictly as
reviewable suggestions.
"""

from flask import Blueprint, current_app, request

from backend.middleware.authentication import csrf_required, login_required
from backend.services.ai_service import analyze_civic_image, classify_complaint_text
from backend.utils.helpers import api_error, api_success
from backend.utils.validators import sanitize_text, validate_coordinates, validate_image_file

ai_bp = Blueprint("ai", __name__, url_prefix="/api/ai")


@ai_bp.post("/analyze-image")
@login_required
@csrf_required
def analyze_image():
    image_file = request.files.get("image")
    ok_img, img_bytes, ext, img_err = validate_image_file(
        image_file,
        current_app.config["ALLOWED_IMAGE_EXTENSIONS"],
        current_app.config["MAX_IMAGE_SIZE_BYTES"],
    )
    if not ok_img:
        return api_error(img_err, 400)

    lat_raw = request.form.get("latitude")
    lng_raw = request.form.get("longitude")
    lat = lng = None
    if lat_raw not in (None, "") and lng_raw not in (None, ""):
        ok_coords, parsed_lat, parsed_lng, _ = validate_coordinates(lat_raw, lng_raw)
        if ok_coords:
            lat, lng = parsed_lat, parsed_lng

    user_hint = sanitize_text(request.form.get("hint", ""), 300)

    try:
        suggestion = analyze_civic_image(img_bytes, ext, latitude=lat, longitude=lng, user_hint=user_hint)
        return api_success({"suggestion": suggestion}, "AI analysis complete. Review before submitting.")
    except RuntimeError as exc:
        return api_error(str(exc), 503)
    except ValueError as exc:
        return api_error(str(exc), 502)
    except Exception as exc:
        current_app.logger.error("Gemini analyze-image error: %s", exc)
        return api_error("AI image analysis failed. Please fill in the form manually and try again.", 502)


@ai_bp.post("/classify-complaint")
@login_required
@csrf_required
def classify_complaint():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return api_error("JSON request body is required.", 400)

    title = sanitize_text(payload.get("title", ""), 200)
    description = sanitize_text(payload.get("description", ""), 2000)
    if len(title) < 3 and len(description) < 10:
        return api_error("Provide a title or description to classify.", 400)

    lat = lng = None
    if payload.get("latitude") is not None and payload.get("longitude") is not None:
        ok_coords, parsed_lat, parsed_lng, _ = validate_coordinates(
            payload.get("latitude"), payload.get("longitude")
        )
        if ok_coords:
            lat, lng = parsed_lat, parsed_lng

    try:
        suggestion = classify_complaint_text(title, description, latitude=lat, longitude=lng)
        return api_success({"suggestion": suggestion}, "AI classification complete.")
    except RuntimeError as exc:
        return api_error(str(exc), 503)
    except ValueError as exc:
        return api_error(str(exc), 502)
    except Exception as exc:
        current_app.logger.error("Gemini classify-complaint error: %s", exc)
        return api_error("AI classification failed. Please choose a category manually.", 502)
