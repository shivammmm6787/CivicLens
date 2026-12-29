/**
 * backend/src/services/authService.js
 */
import {
  createUser,
  findUserByEmail,
  findUserById,
  updateUser,
} from '../../../database/collections/users.js';
import {
  createResetToken,
  findValidResetToken,
  markResetTokenUsed,
} from '../../../database/collections/passwordResets.js';
import {
  createEmailVerificationToken,
  findValidEmailVerificationToken,
  markEmailVerificationTokenUsed,
} from '../../../database/collections/emailVerifications.js';
import { revokeUserSessions } from '../../../database/collections/sessions.js';
import { generateRandomToken, hashPassword, hashToken, verifyPassword } from '../utils/crypto.js';
import { serializeUser } from '../utils/serializers.js';
import { sendPasswordResetEmail, sendVerificationEmail } from './emailService.js';

export async function registerCitizen(config, { full_name, email, password, phone = '', address = '' }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await findUserByEmail(normalizedEmail);
  if (existing) {
    return { ok: false, status: 409, message: 'An account with this email address already exists.' };
  }

  const now = new Date();
  const userDoc = {
    full_name: full_name.trim(),
    email: normalizedEmail,
    password_hash: hashPassword(password),
    phone: phone.trim(),
    address: address.trim(),
    role: 'citizen', // Strictly forced server-side — prevents privilege escalation
    is_active: true,
    email_verified: false,
    email_verified_at: null,
    created_at: now,
    updated_at: now,
    last_login_at: now,
  };

  const userId = await createUser(userDoc);
  const created = await findUserById(userId);

  // Create single-use email verification token (SHA-256 hashed in MongoDB)
  const rawToken = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + config.emailVerificationHours * 60 * 60 * 1000);
  await createEmailVerificationToken({ userId, tokenHash: hashToken(rawToken), expiresAt });

  const verifyUrl = `${config.frontendUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const emailResult = await sendVerificationEmail(config, {
    to: normalizedEmail,
    fullName: userDoc.full_name,
    verifyUrl,
  });

  if (!emailResult.delivered && config.env !== 'production') {
    console.info(`[auth] Verification link for ${normalizedEmail}: ${verifyUrl}`);
  }

  return {
    ok: true,
    status: 201,
    message: emailResult.delivered
      ? 'Account created! Please check your email to verify your address.'
      : 'Account created! Configure SMTP in .env to send live verification emails.',
    user: serializeUser(created),
    userId,
    verificationEmailSent: emailResult.delivered,
  };
}

export async function loginUser({ email, password }) {
  const user = await findUserByEmail(email.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return { ok: false, status: 401, message: 'Invalid email or password.' };
  }
  if (user.is_active === false) {
    return { ok: false, status: 403, message: 'This account has been deactivated by an administrator.' };
  }

  await updateUser(user._id, { last_login_at: new Date() });
  const refreshed = await findUserById(user._id);
  return {
    ok: true,
    status: 200,
    message: 'Signed in successfully.',
    user: serializeUser(refreshed),
    userId: user._id,
  };
}

export async function verifyEmailToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 16) {
    return { ok: false, status: 400, message: 'Invalid verification token.' };
  }
  const tokenHash = hashToken(rawToken.trim());
  const record = await findValidEmailVerificationToken(tokenHash);
  if (!record) {
    return { ok: false, status: 400, message: 'Verification link is invalid or has expired.' };
  }

  const consumed = await markEmailVerificationTokenUsed(record._id);
  if (!consumed) {
    return { ok: false, status: 400, message: 'This verification link has already been used.' };
  }

  await updateUser(record.user_id, {
    email_verified: true,
    email_verified_at: new Date(),
  });
  const user = await findUserById(record.user_id);
  return {
    ok: true,
    status: 200,
    message: 'Email address verified successfully!',
    user: serializeUser(user),
  };
}

export async function resendVerificationEmail(config, user) {
  if (user.email_verified) {
    return { ok: true, status: 200, message: 'Your email address is already verified.', delivered: false };
  }
  const rawToken = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + config.emailVerificationHours * 60 * 60 * 1000);
  await createEmailVerificationToken({ userId: user._id, tokenHash: hashToken(rawToken), expiresAt });

  const verifyUrl = `${config.frontendUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const emailResult = await sendVerificationEmail(config, {
    to: user.email,
    fullName: user.full_name,
    verifyUrl,
  });

  if (!emailResult.delivered && config.env !== 'production') {
    console.info(`[auth] Verification link for ${user.email}: ${verifyUrl}`);
  }

  return {
    ok: true,
    status: 200,
    message: emailResult.delivered
      ? 'Verification email sent! Please check your inbox.'
      : 'SMTP email is not configured on the backend (.env).',
    delivered: emailResult.delivered,
  };
}

export async function requestPasswordReset(config, email) {
  const genericMsg =
    'If an account exists for that email address, a password reset link has been sent.';
  const user = await findUserByEmail(email.trim().toLowerCase());
  if (!user || user.is_active === false) {
    return { ok: true, status: 200, message: genericMsg, delivered: false };
  }

  const rawToken = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + config.passwordResetMinutes * 60 * 1000);
  await createResetToken({ userId: user._id, tokenHash: hashToken(rawToken), expiresAt });

  const resetUrl = `${config.frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
  const emailResult = await sendPasswordResetEmail(config, {
    to: user.email,
    fullName: user.full_name,
    resetUrl,
  });

  if (!emailResult.delivered && config.env !== 'production') {
    console.info(`[auth] Password reset link for ${user.email}: ${resetUrl}`);
  }

  return {
    ok: true,
    status: 200,
    message: emailResult.delivered
      ? genericMsg
      : 'SMTP email is not configured on the backend (.env). A reset link cannot be emailed until SMTP credentials are set.',
    delivered: emailResult.delivered,
  };
}

export async function resetPasswordWithToken({ token, password }) {
  const tokenHash = hashToken(token.trim());
  const record = await findValidResetToken(tokenHash);
  if (!record) {
    return { ok: false, status: 400, message: 'Password reset link is invalid or has expired.' };
  }

  const consumed = await markResetTokenUsed(record._id);
  if (!consumed) {
    return { ok: false, status: 400, message: 'This password reset link has already been used.' };
  }

  await updateUser(record.user_id, { password_hash: hashPassword(password) });
  await revokeUserSessions(record.user_id);

  return {
    ok: true,
    status: 200,
    message: 'Password updated successfully. Please sign in with your new password.',
  };
}
