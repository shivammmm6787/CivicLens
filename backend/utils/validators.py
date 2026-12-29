"""
backend/utils/validators.py
---------------------------
Input validation utilities for CivicLens.
Never trust user-supplied data—validate format, length, ranges, enums, and
actual image bytes before saving anything to MongoDB or disk.
"""

import io
import re
from typing import Optional

from bson import ObjectId
from PIL import Image, UnidentifiedImageError

ALLOWED_CATEGORIES = [
    "Road Potholes",
    "Garbage Problem",
    "Water Leakage",
    "Broken Streetlight",
    "Drainage Problem",
    "Damaged Public Infrastructure",
    "Other",
]

ALLOWED_STATUSES = [
    "pending",
    "under_review",
    "in_progress",
    "resolved",
    "rejected",
]

ALLOWED_PRIORITIES = ["low", "medium", "high", "critical"]

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
PHONE_REGEX = re.compile(r"^[0-9+\-\s()]{7,20}$")
ALLOWED_PIL_FORMATS = {"PNG", "JPEG", "WEBP"}


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def is_valid_email(email: str) -> bool:
    cleaned = normalize_email(email)
    return 5 <= len(cleaned) <= 254 and bool(EMAIL_REGEX.match(cleaned))


def validate_password_strength(password: str, min_length: int = 8) -> tuple[bool, str]:
    """Require a reasonably strong password (length + letter + digit)."""
    if not isinstance(password, str) or len(password) < min_length:
        return False, f"Password must be at least {min_length} characters long."
    if len(password) > 128:
        return False, "Password must be 128 characters or fewer."
    if not re.search(r"[A-Za-z]", password):
        return False, "Password must include at least one letter."
    if not re.search(r"\d", password):
        return False, "Password must include at least one number."
    return True, ""


def is_valid_phone(phone: str) -> bool:
    if not phone:
        return True
    return bool(PHONE_REGEX.match(phone.strip()))


def is_valid_object_id(value: str) -> bool:
    if not isinstance(value, str):
        return False
    return ObjectId.is_valid(value.strip())


def parse_object_id(value: str) -> Optional[ObjectId]:
    if not is_valid_object_id(value):
        return None
    return ObjectId(value.strip())


def validate_coordinates(lat_raw, lng_raw) -> tuple[bool, float, float, str]:
    """Validate geographic latitude (-90..90) and longitude (-180..180)."""
    try:
        lat = float(lat_raw)
        lng = float(lng_raw)
    except (TypeError, ValueError):
        return False, 0.0, 0.0, "Valid numeric latitude and longitude are required."

    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
        return False, 0.0, 0.0, "Coordinates are out of valid geographic range."

    return True, round(lat, 6), round(lng, 6), ""


def validate_category(category: str) -> bool:
    return category in ALLOWED_CATEGORIES


def validate_status(status: str) -> bool:
    return status in ALLOWED_STATUSES


def validate_priority(priority: str) -> bool:
    return priority in ALLOWED_PRIORITIES


def validate_image_file(
    file_storage,
    allowed_extensions: set[str],
    max_bytes: int,
) -> tuple[bool, bytes, str, str]:
    """
    Validate an uploaded image by:
    1. Checking filename extension
    2. Checking raw byte size
    3. Opening actual image bytes with Pillow to ensure it is a real image
       (prevents renamed malicious files like shell.php.jpg)
    Returns: (is_valid, image_bytes, safe_extension, error_message)
    """
    if file_storage is None or not getattr(file_storage, "filename", ""):
        return False, b"", "", "No image file provided."

    filename = file_storage.filename.strip()
    if "." not in filename:
        return False, b"", "", "Image file must have a valid extension (.jpg, .jpeg, .png, .webp)."

    ext = filename.rsplit(".", 1)[1].lower()
    if ext not in allowed_extensions:
        allowed_list = ", ".join(sorted(allowed_extensions))
        return False, b"", "", f"Unsupported image type. Allowed types: {allowed_list}."

    data = file_storage.read()
    if not data:
        return False, b"", "", "Uploaded image file is empty."
    if len(data) > max_bytes:
        max_mb = max_bytes // (1024 * 1024)
        return False, b"", "", f"Image size exceeds maximum allowed limit of {max_mb} MB."

    try:
        with Image.open(io.BytesIO(data)) as img:
            img_format = (img.format or "").upper()
            img.verify()
    except (UnidentifiedImageError, OSError, SyntaxError):
        return False, b"", "", "Uploaded file is corrupted or not a valid image."

    if img_format not in ALLOWED_PIL_FORMATS:
        return False, b"", "", "Image content does not match a supported format (PNG, JPEG, WEBP)."

    normalized_ext = "jpg" if img_format == "JPEG" else img_format.lower()
    return True, data, normalized_ext, ""


def sanitize_text(value: str, max_length: int) -> str:
    """Trim whitespace and enforce maximum character length."""
    if value is None:
        return ""
    return str(value).strip()[:max_length]
