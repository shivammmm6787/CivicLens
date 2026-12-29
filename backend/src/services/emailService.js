/**
 * backend/src/services/emailService.js
 * ------------------------------------
 * Sends transactional emails (email verification, password reset, status alerts)
 * using Nodemailer SMTP. Never logs raw credentials. In development when SMTP
 * is not configured, returns `delivered: false` with a clear status message so
 * the caller can inform the user honestly.
 */
import nodemailer from 'nodemailer';

function createTransporter(config) {
  if (!config.mailServer || !config.mailUser || !config.mailPassword) {
    return null;
  }
  return nodemailer.createTransport({
    host: config.mailServer,
    port: config.mailPort,
    secure: config.mailPort === 465,
    auth: {
      user: config.mailUser,
      pass: config.mailPassword,
    },
  });
}

async function sendMailSafe(config, { to, subject, text, html }) {
  const transporter = createTransporter(config);
  if (!transporter) {
    return {
      delivered: false,
      configured: false,
      message: 'SMTP email is not configured on the backend (.env).',
    };
  }
  try {
    await transporter.sendMail({
      from: config.mailFrom,
      to,
      subject,
      text,
      html,
    });
    return { delivered: true, configured: true, message: 'Email sent successfully.' };
  } catch (err) {
    console.error('[email] Failed to send email:', err.message);
    return {
      delivered: false,
      configured: true,
      message: 'Failed to send email via SMTP server.',
    };
  }
}

export async function sendVerificationEmail(config, { to, fullName, verifyUrl }) {
  return sendMailSafe(config, {
    to,
    subject: 'Verify your CivicLens email address',
    text: `Hello ${fullName},\n\nPlease verify your CivicLens account by visiting:\n${verifyUrl}\n\nThis link expires in ${config.emailVerificationHours} hours.\n\nIf you did not create this account, you can safely ignore this email.`,
    html: `
      <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0f766e;">Verify your CivicLens account</h2>
        <p>Hello ${fullName},</p>
        <p>Welcome to CivicLens! Confirm your email address to complete your citizen account setup.</p>
        <p style="margin:24px 0;">
          <a href="${verifyUrl}" style="background:#0d9488;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Verify Email Address</a>
        </p>
        <p style="font-size:13px;color:#64748b;">This link expires in ${config.emailVerificationHours} hours. If the button doesn't work, copy this URL:<br>${verifyUrl}</p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(config, { to, fullName, resetUrl }) {
  return sendMailSafe(config, {
    to,
    subject: 'Reset your CivicLens password',
    text: `Hello ${fullName},\n\nReset your CivicLens password using this single-use link:\n${resetUrl}\n\nThis link expires in ${config.passwordResetMinutes} minutes.\n\nIf you did not request a reset, ignore this email.`,
    html: `
      <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0f766e;">Reset your CivicLens password</h2>
        <p>Hello ${fullName},</p>
        <p>We received a request to reset your password. Use the button below within ${config.passwordResetMinutes} minutes:</p>
        <p style="margin:24px 0;">
          <a href="${resetUrl}" style="background:#0f172a;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Reset Password</a>
        </p>
        <p style="font-size:13px;color:#64748b;">If you did not request this, you can safely ignore this email.<br>${resetUrl}</p>
      </div>
    `,
  });
}
