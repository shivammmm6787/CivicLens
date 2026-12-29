/**
 * backend/src/utils/serializers.js
 * --------------------------------
 * Converts MongoDB documents into clean, safe JSON payloads (never exposes
 * password_hash, raw token hashes, or reporter PII in public endpoints).
 */

function toIso(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function serializeUser(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    full_name: doc.full_name || '',
    email: doc.email || '',
    phone: doc.phone || '',
    address: doc.address || '',
    role: doc.role || 'citizen',
    is_active: Boolean(doc.is_active ?? true),
    email_verified: Boolean(doc.email_verified ?? false),
    created_at: toIso(doc.created_at),
    updated_at: toIso(doc.updated_at),
    last_login_at: toIso(doc.last_login_at),
  };
}

export function serializeComplaint(doc, { includeReporterEmail = false } = {}) {
  if (!doc) return null;
  const payload = {
    id: String(doc._id),
    complaint_id: doc.complaint_id || '',
    user_id: doc.user_id ? String(doc.user_id) : null,
    reporter_name: doc.reporter_name || 'Citizen',
    title: doc.title || '',
    description: doc.description || '',
    category: doc.category || 'Other',
    status: doc.status || 'pending',
    priority: doc.priority || 'medium',
    location_address: doc.location_address || '',
    latitude: Number(doc.latitude),
    longitude: Number(doc.longitude),
    image_filename: doc.image_filename || null,
    image_url: doc.image_filename ? `/api/complaints/uploads/${doc.image_filename}` : null,
    resolution_image_filename: doc.resolution_image_filename || null,
    resolution_image_url: doc.resolution_image_filename
      ? `/api/complaints/uploads/${doc.resolution_image_filename}`
      : null,
    assigned_department_id: doc.assigned_department_id ? String(doc.assigned_department_id) : null,
    assigned_department_name: doc.assigned_department_name || null,
    admin_notes: doc.admin_notes || '',
    resolution_note: doc.resolution_note || '',
    ai_analysis: doc.ai_analysis || null,
    citizen_verified: Boolean(doc.citizen_verified ?? false),
    citizen_verified_at: toIso(doc.citizen_verified_at),
    citizen_verification_feedback: doc.citizen_verification_feedback || '',
    reopen_count: Number(doc.reopen_count || 0),
    reported_at: toIso(doc.reported_at || doc.created_at),
    created_at: toIso(doc.created_at),
    updated_at: toIso(doc.updated_at),
    resolved_by_admin_at: toIso(doc.resolved_by_admin_at),
    resolved_at: toIso(doc.resolved_at),
  };
  if (includeReporterEmail) {
    payload.reporter_email = doc.reporter_email || '';
  }
  return payload;
}

export function serializePublicSnapshot(doc) {
  if (!doc) return null;
  return {
    complaint_id: doc.complaint_id || '',
    title: doc.title || '',
    category: doc.category || 'Other',
    status: doc.status || 'pending',
    priority: doc.priority || 'medium',
    location_address: doc.location_address || '',
    latitude: Number(doc.latitude),
    longitude: Number(doc.longitude),
    assigned_department_name: doc.assigned_department_name || null,
    citizen_verified: Boolean(doc.citizen_verified ?? false),
    has_photo: Boolean(doc.image_filename),
    created_at: toIso(doc.created_at),
    resolved_at: toIso(doc.resolved_at),
  };
}

export function serializeUpdate(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    status: doc.status || null,
    message: doc.message || '',
    updated_by_name: doc.updated_by_name || 'System',
    updated_by_role: doc.updated_by_role || 'system',
    created_at: toIso(doc.created_at),
  };
}

export function serializeNotification(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    title: doc.title || '',
    message: doc.message || '',
    type: doc.type || 'info',
    complaint_id: doc.complaint_id || null,
    is_read: Boolean(doc.is_read),
    created_at: toIso(doc.created_at),
  };
}

export function serializeDepartment(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    name: doc.name || '',
    code: doc.code || '',
    description: doc.description || '',
    categories: Array.isArray(doc.categories) ? doc.categories : [],
    email: doc.email || '',
  };
}

export function serializeNews(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    title: doc.title || '',
    summary: doc.summary || '',
    content: doc.content || '',
    category: doc.category || 'Civic Update',
    author_name: doc.author_name || 'CivicLens Desk',
    published: Boolean(doc.published),
    published_at: toIso(doc.published_at || doc.created_at),
    created_at: toIso(doc.created_at),
  };
}

export function serializeReport(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    title: doc.title || '',
    period: doc.period || '',
    summary: doc.summary || '',
    metrics_snapshot: doc.metrics_snapshot || null,
    author_name: doc.author_name || 'CivicLens Operations',
    published: Boolean(doc.published),
    published_at: toIso(doc.published_at || doc.created_at),
    created_at: toIso(doc.created_at),
  };
}

export function apiSuccess(res, data = null, message = 'OK', status = 200) {
  return res.status(status).json({ success: true, message, data });
}

export function apiError(res, message = 'Request failed.', status = 400, details = undefined) {
  const body = { success: false, message };
  if (details !== undefined) body.details = details;
  return res.status(status).json(body);
}
