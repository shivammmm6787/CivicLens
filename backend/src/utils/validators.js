/**
 * backend/src/utils/validators.js
 * -------------------------------
 * Zod schemas and shared enum checks.
 */
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  ALLOWED_CATEGORIES,
  ALLOWED_PRIORITIES,
  ALLOWED_STATUSES,
} from '../../../database/schemas.js';

export { ALLOWED_CATEGORIES, ALLOWED_PRIORITIES, ALLOWED_STATUSES };

export function parseObjectId(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ObjectId.isValid(trimmed)) return null;
  try {
    return new ObjectId(trimmed);
  } catch {
    return null;
  }
}

export const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Valid email address is required.').max(254).transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/\d/, 'Password must contain at least one number.'),
  phone: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required.').transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Password is required.'),
});

export const emailOnlySchema = z.object({
  email: z.string().trim().email('Valid email address is required.').transform((v) => v.toLowerCase()),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Valid reset token is required.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/\d/, 'Password must contain at least one number.'),
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Current password is required.'),
  new_password: z
    .string()
    .min(8, 'New password must be at least 8 characters long.')
    .max(128)
    .regex(/[A-Za-z]/, 'New password must contain at least one letter.')
    .regex(/\d/, 'New password must contain at least one number.'),
});

export const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
});

export const createComplaintSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(150),
  description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(3000),
  category: z.enum(ALLOWED_CATEGORIES, { errorMap: () => ({ message: 'Invalid complaint category.' }) }),
  priority: z.enum(ALLOWED_PRIORITIES).optional().default('medium'),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  location_address: z.string().trim().max(400).optional().default(''),
  ai_analysis: z.any().optional(),
});

export const updateComplaintSchema = z.object({
  title: z.string().trim().min(3).max(150).optional(),
  description: z.string().trim().min(10).max(3000).optional(),
  category: z.enum(ALLOWED_CATEGORIES).optional(),
  priority: z.enum(ALLOWED_PRIORITIES).optional(),
  location_address: z.string().trim().max(400).optional(),
});

export const adminStatusSchema = z.object({
  status: z.enum(ALLOWED_STATUSES),
  priority: z.enum(ALLOWED_PRIORITIES).optional(),
  note: z.string().trim().max(1000).optional().default(''),
});

export const citizenVerifySchema = z.object({
  decision: z.enum(['confirm', 'reopen']),
  feedback: z.string().trim().max(1000).optional().default(''),
});

export const newsSchema = z.object({
  title: z.string().trim().min(3).max(180),
  summary: z.string().trim().min(5).max(600),
  content: z.string().trim().max(8000).optional().default(''),
  category: z.string().trim().min(2).max(60).optional().default('Civic Update'),
  published: z.boolean().optional().default(true),
});

export const reportSchema = z.object({
  title: z.string().trim().min(3).max(180),
  period: z.string().trim().min(2).max(60),
  summary: z.string().trim().min(5).max(2000),
  published: z.boolean().optional().default(true),
});

export const departmentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(20).transform((v) => v.toUpperCase()),
  description: z.string().trim().max(300).optional().default(''),
  email: z.string().trim().email().optional().or(z.literal('')).default(''),
  categories: z.array(z.string().trim()).optional().default([]),
});

export function formatZodError(err) {
  return err.issues.map((i) => i.message).join(' ');
}
