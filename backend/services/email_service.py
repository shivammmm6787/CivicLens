"""
backend/services/email_service.py
---------------------------------
Sends transactional emails (such as password-reset links) via SMTP using
Python's built-in `smtplib` and `email.message.EmailMessage`.
"""

import smtplib
import ssl
from email.message import EmailMessage

from flask import current_app


def send_password_reset_email(
    to_email: str,
    full_name: str,
    reset_link: str,
    expires_minutes: int = 30,
) -> tuple[bool, str]:
    """
    Send a password reset link email.
    When SMTP credentials are not configured in .env during local development,
    prints a clear notice in the backend console instead of crashing.
    """
    server = current_app.config.get("MAIL_SERVER", "").strip()
    port = int(current_app.config.get("MAIL_PORT", 587))
    username = current_app.config.get("MAIL_USERNAME", "").strip()
    password = current_app.config.get("MAIL_PASSWORD", "").strip()
    mail_from = current_app.config.get("MAIL_FROM", "no-reply@civiclens.local").strip()

    if not server or not username or not password:
        if not current_app.config.get("IS_PRODUCTION", False):
            current_app.logger.info(
                "[DEV EMAIL] SMTP not configured. Password reset link for %s: %s",
                to_email,
                reset_link,
            )
            return False, "SMTP not configured; reset link logged to development console."
        return False, "Email service is not configured on the server."

    msg = EmailMessage()
    msg["Subject"] = "Reset Your CivicLens Password"
    msg["From"] = mail_from
    msg["To"] = to_email

    text_body = (
        f"Hello {full_name},\n\n"
        "We received a request to reset your CivicLens account password.\n"
        f"Click the link below within {expires_minutes} minutes to choose a new password:\n\n"
        f"{reset_link}\n\n"
        "If you did not request this, you can safely ignore this email.\n\n"
        "- The CivicLens Team"
    )
    msg.set_content(text_body)

    html_body = f"""
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#0b1727;margin-top:0;">CivicLens Password Reset</h2>
      <p style="color:#334155;">Hello {full_name},</p>
      <p style="color:#334155;">We received a request to reset your password. This link expires in <strong>{expires_minutes} minutes</strong> and can only be used once.</p>
      <p style="margin:24px 0;">
        <a href="{reset_link}" style="background:#0d9488;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">
          Reset Password
        </a>
      </p>
      <p style="color:#64748b;font-size:13px;">If the button doesn't work, copy and paste this URL:<br>{reset_link}</p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">
      <p style="color:#94a3b8;font-size:12px;">If you did not request a password reset, no action is needed.</p>
    </div>
    """
    msg.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    try:
        if port == 465:
            with smtplib.SMTP_SSL(server, port, context=context, timeout=15) as smtp:
                smtp.login(username, password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(server, port, timeout=15) as smtp:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
                smtp.login(username, password)
                smtp.send_message(msg)
        return True, "Email sent successfully."
    except Exception as exc:
        current_app.logger.error("Failed to send password reset email: %s", exc)
        return False, str(exc)
