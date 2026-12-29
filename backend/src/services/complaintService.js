/**
 * backend/src/services/complaintService.js
 * ----------------------------------------
 * Core grievance lifecycle business logic including:
 * - Submission with validated image evidence & optional Gemma 4 metadata
 * - Ownership-enforced reading, editing (pending), deleting (pending)
 * - Admin department assignment & status transitions
 * - Mandatory citizen verification step before marking a complaint fully resolved
 * - Automatic citizen/admin notifications on every status change
 */
import {
  createComplaint,
  deleteComplaint,
  findComplaintByCode,
  findComplaintByObjectId,
  getComplaintAnalyticsSummary,
  listComplaints,
  updateComplaint,
} from '../../../database/collections/complaints.js';
import {
  addComplaintUpdate,
  deleteUpdatesForComplaint,
  getUpdatesForComplaint,
} from '../../../database/collections/complaintUpdates.js';
import { findDepartmentById } from '../../../database/collections/departments.js';
import { createNotification } from '../../../database/collections/notifications.js';
import { countUsersByRole, listUsers } from '../../../database/collections/users.js';
import { generateComplaintId } from '../utils/crypto.js';
import { deleteImageIfExists, saveImageBuffer, validateImageFile } from '../utils/imageValidation.js';
import { parseObjectId } from '../utils/validators.js';
import { serializeComplaint, serializeUpdate } from '../utils/serializers.js';

const STATUS_LABELS = {
  pending: 'Pending',
  under_review: 'Under Review',
  in_progress: 'In Progress',
  awaiting_verification: 'Awaiting Citizen Verification',
  resolved: 'Resolved (Verified)',
  reopened: 'Reopened by Citizen',
  rejected: 'Rejected',
};

export async function resolveComplaint(identifier) {
  const oid = parseObjectId(identifier);
  if (oid) {
    const byId = await findComplaintByObjectId(oid);
    if (byId) return byId;
  }
  return findComplaintByCode(identifier);
}

export function buildComplaintFilter(query = {}, userScopeId = null) {
  const filter = {};
  if (userScopeId) {
    filter.user_id = userScopeId;
  }
  if (query.status && query.status !== 'all') {
    filter.status = String(query.status).trim();
  }
  if (query.category && query.category !== 'all') {
    filter.category = String(query.category).trim();
  }
  if (query.priority && query.priority !== 'all') {
    filter.priority = String(query.priority).trim();
  }
  if (query.search && String(query.search).trim()) {
    const escaped = String(query.search)
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { complaint_id: { $regex: escaped, $options: 'i' } },
      { title: { $regex: escaped, $options: 'i' } },
      { description: { $regex: escaped, $options: 'i' } },
      { location_address: { $regex: escaped, $options: 'i' } },
    ];
  }
  return filter;
}

function sanitizeAiAnalysis(raw) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  return {
    model: String(obj.model || '').slice(0, 80),
    issue_detected: Boolean(obj.issue_detected ?? true),
    category: String(obj.category || '').slice(0, 80),
    severity: String(obj.severity || obj.priority || '').slice(0, 20),
    confidence: Number.isFinite(Number(obj.confidence)) ? Number(obj.confidence) : null,
    reasoning: String(obj.reasoning || '').slice(0, 500),
    recommended_action: String(obj.recommended_action || '').slice(0, 300),
    observed_hazards: Array.isArray(obj.observed_hazards)
      ? obj.observed_hazards.map((h) => String(h).slice(0, 120)).slice(0, 6)
      : [],
    analyzed_at: obj.analyzed_at || null,
  };
}

export async function submitComplaint(config, user, parsedInput, imageFile) {
  let imageFilename = null;
  if (imageFile) {
    const check = validateImageFile(imageFile, config.maxImageSizeBytes);
    if (!check.ok) {
      return { ok: false, status: 400, message: check.error };
    }
    imageFilename = saveImageBuffer(config.uploadDir, check.buffer, check.ext);
  }

  const now = new Date();
  let complaintId = generateComplaintId();
  let insertedId = null;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const doc = {
      complaint_id: complaintId,
      user_id: user._id,
      reporter_name: user.full_name,
      reporter_email: user.email,
      title: parsedInput.title,
      description: parsedInput.description,
      category: parsedInput.category,
      status: 'pending',
      priority: parsedInput.priority || 'medium',
      location_address: parsedInput.location_address || '',
      latitude: Number(Number(parsedInput.latitude).toFixed(6)),
      longitude: Number(Number(parsedInput.longitude).toFixed(6)),
      image_filename: imageFilename,
      resolution_image_filename: null,
      assigned_department_id: null,
      assigned_department_name: null,
      admin_notes: '',
      resolution_note: '',
      ai_analysis: sanitizeAiAnalysis(parsedInput.ai_analysis),
      citizen_verified: false,
      citizen_verified_at: null,
      citizen_verification_feedback: '',
      reopen_count: 0,
      reported_at: now,
      created_at: now,
      updated_at: now,
      resolved_by_admin_at: null,
      resolved_at: null,
    };

    try {
      insertedId = await createComplaint(doc);
      break;
    } catch (err) {
      if (err?.code === 11000 && attempt < 4) {
        complaintId = generateComplaintId();
        continue;
      }
      if (imageFilename) deleteImageIfExists(config.uploadDir, imageFilename);
      throw err;
    }
  }

  await addComplaintUpdate({
    complaint_object_id: insertedId,
    status: 'pending',
    message: `Complaint ${complaintId} submitted by citizen.`,
    updated_by_id: user._id,
    updated_by_name: user.full_name,
    updated_by_role: user.role,
    created_at: now,
  });

  await createNotification({
    userId: user._id,
    title: 'Complaint Submitted',
    message: `Your report "${parsedInput.title}" (${complaintId}) has been received and is pending review.`,
    type: 'info',
    complaintId,
    complaintObjectId: insertedId,
  });

  const created = await findComplaintByObjectId(insertedId);
  return {
    ok: true,
    status: 201,
    message: 'Complaint submitted successfully.',
    data: { complaint: serializeComplaint(created, { includeReporterEmail: true }) },
  };
}

export async function getComplaintDetail(identifier, user) {
  const doc = await resolveComplaint(identifier);
  if (!doc) {
    return { ok: false, status: 404, message: 'Complaint not found.' };
  }
  const isAdmin = user.role === 'admin';
  const isOwner = String(doc.user_id) === String(user._id);
  if (!isAdmin && !isOwner) {
    return { ok: false, status: 403, message: 'You do not have permission to view this complaint.' };
  }

  const updates = await getUpdatesForComplaint(doc._id);
  return {
    ok: true,
    status: 200,
    message: 'Complaint loaded.',
    data: {
      complaint: serializeComplaint(doc, { includeReporterEmail: true }),
      timeline: updates.map(serializeUpdate),
    },
  };
}

export async function editOwnComplaint(identifier, user, parsedInput) {
  const doc = await resolveComplaint(identifier);
  if (!doc) return { ok: false, status: 404, message: 'Complaint not found.' };

  const isAdmin = user.role === 'admin';
  const isOwner = String(doc.user_id) === String(user._id);
  if (!isAdmin && !isOwner) {
    return { ok: false, status: 403, message: 'You do not have permission to edit this complaint.' };
  }
  if (!isAdmin && doc.status !== 'pending') {
    return { ok: false, status: 400, message: 'Only pending complaints can be edited by citizens.' };
  }

  const updates = {};
  for (const key of ['title', 'description', 'category', 'priority', 'location_address']) {
    if (parsedInput[key] !== undefined) updates[key] = parsedInput[key];
  }
  if (Object.keys(updates).length === 0) {
    return { ok: false, status: 400, message: 'No valid fields provided to update.' };
  }

  await updateComplaint(doc._id, updates);
  await addComplaintUpdate({
    complaint_object_id: doc._id,
    status: doc.status,
    message: 'Complaint details updated.',
    updated_by_id: user._id,
    updated_by_name: user.full_name,
    updated_by_role: user.role,
    created_at: new Date(),
  });

  const refreshed = await findComplaintByObjectId(doc._id);
  return {
    ok: true,
    status: 200,
    message: 'Complaint updated.',
    data: { complaint: serializeComplaint(refreshed, { includeReporterEmail: true }) },
  };
}

export async function deleteOwnComplaint(config, identifier, user) {
  const doc = await resolveComplaint(identifier);
  if (!doc) return { ok: false, status: 404, message: 'Complaint not found.' };

  const isAdmin = user.role === 'admin';
  const isOwner = String(doc.user_id) === String(user._id);
  if (!isAdmin && !isOwner) {
    return { ok: false, status: 403, message: 'You do not have permission to delete this complaint.' };
  }
  if (!isAdmin && doc.status !== 'pending') {
    return { ok: false, status: 400, message: 'Only pending complaints can be deleted by citizens.' };
  }

  deleteImageIfExists(config.uploadDir, doc.image_filename);
  deleteImageIfExists(config.uploadDir, doc.resolution_image_filename);
  await deleteUpdatesForComplaint(doc._id);
  await deleteComplaint(doc._id);
  return { ok: true, status: 200, message: 'Complaint deleted successfully.' };
}

export async function adminUpdateComplaintStatus(config, identifier, adminUser, parsedInput, proofFile = null) {
  const doc = await resolveComplaint(identifier);
  if (!doc) return { ok: false, status: 404, message: 'Complaint not found.' };

  // Enforce Citizen Verification workflow: admins move work to 'awaiting_verification'
  // instead of unilaterally closing a citizen's complaint as fully 'resolved'.
  let targetStatus = parsedInput.status;
  let noteSuffix = '';
  if (targetStatus === 'resolved' && !doc.citizen_verified) {
    targetStatus = 'awaiting_verification';
    noteSuffix = ' (Moved to Awaiting Citizen Verification — citizen must confirm before full closure.)';
  }

  let resolutionFilename = doc.resolution_image_filename || null;
  if (proofFile) {
    const check = validateImageFile(proofFile, config.maxImageSizeBytes);
    if (!check.ok) {
      return { ok: false, status: 400, message: check.error };
    }
    resolutionFilename = saveImageBuffer(config.uploadDir, check.buffer, check.ext);
  }

  const now = new Date();
  const updates = {
    status: targetStatus,
    priority: parsedInput.priority || doc.priority,
    resolution_image_filename: resolutionFilename,
  };
  if (parsedInput.note) {
    updates.admin_notes = parsedInput.note;
    if (targetStatus === 'awaiting_verification') {
      updates.resolution_note = parsedInput.note;
    }
  }
  if (targetStatus === 'awaiting_verification') {
    updates.resolved_by_admin_at = now;
  }

  await updateComplaint(doc._id, updates);

  const label = STATUS_LABELS[targetStatus] || targetStatus;
  const timelineMsg = parsedInput.note
    ? `Status changed to ${label}: ${parsedInput.note}${noteSuffix}`
    : `Status changed to ${label}.${noteSuffix}`;

  await addComplaintUpdate({
    complaint_object_id: doc._id,
    status: targetStatus,
    message: timelineMsg,
    updated_by_id: adminUser._id,
    updated_by_name: adminUser.full_name,
    updated_by_role: 'admin',
    created_at: now,
  });

  const notifTitle =
    targetStatus === 'awaiting_verification'
      ? `Action Required: Verify Fix (${doc.complaint_id})`
      : `Complaint ${doc.complaint_id} Updated`;

  const notifMsg =
    targetStatus === 'awaiting_verification'
      ? `Municipal staff marked "${doc.title}" as completed. Please inspect and confirm resolution or reopen it.`
      : `Status is now "${label}".${parsedInput.note ? ` Note: ${parsedInput.note}` : ''}`;

  await createNotification({
    userId: doc.user_id,
    title: notifTitle,
    message: notifMsg,
    type: targetStatus === 'awaiting_verification' ? 'action_required' : targetStatus === 'rejected' ? 'warning' : 'status',
    complaintId: doc.complaint_id,
    complaintObjectId: doc._id,
  });

  const refreshed = await findComplaintByObjectId(doc._id);
  return {
    ok: true,
    status: 200,
    message:
      targetStatus !== parsedInput.status
        ? 'Complaint moved to Awaiting Citizen Verification for citizen sign-off.'
        : 'Complaint status updated.',
    data: { complaint: serializeComplaint(refreshed, { includeReporterEmail: true }) },
  };
}

export async function adminAssignComplaintDepartment(identifier, adminUser, departmentId) {
  const doc = await resolveComplaint(identifier);
  if (!doc) return { ok: false, status: 404, message: 'Complaint not found.' };

  const deptOid = parseObjectId(departmentId);
  if (!deptOid) return { ok: false, status: 400, message: 'Valid department_id is required.' };

  const dept = await findDepartmentById(deptOid);
  if (!dept) return { ok: false, status: 404, message: 'Department not found.' };

  const nextStatus = doc.status === 'pending' ? 'under_review' : doc.status;
  await updateComplaint(doc._id, {
    assigned_department_id: dept._id,
    assigned_department_name: dept.name,
    status: nextStatus,
  });

  await addComplaintUpdate({
    complaint_object_id: doc._id,
    status: nextStatus,
    message: `Assigned to ${dept.name}.`,
    updated_by_id: adminUser._id,
    updated_by_name: adminUser.full_name,
    updated_by_role: 'admin',
    created_at: new Date(),
  });

  await createNotification({
    userId: doc.user_id,
    title: `Department Assigned (${doc.complaint_id})`,
    message: `Your report "${doc.title}" has been assigned to ${dept.name}.`,
    type: 'assignment',
    complaintId: doc.complaint_id,
    complaintObjectId: doc._id,
  });

  const refreshed = await findComplaintByObjectId(doc._id);
  return {
    ok: true,
    status: 200,
    message: `Assigned to ${dept.name}.`,
    data: { complaint: serializeComplaint(refreshed, { includeReporterEmail: true }) },
  };
}

export async function citizenVerifyResolution(identifier, user, { decision, feedback = '' }) {
  const doc = await resolveComplaint(identifier);
  if (!doc) return { ok: false, status: 404, message: 'Complaint not found.' };

  if (String(doc.user_id) !== String(user._id)) {
    return {
      ok: false,
      status: 403,
      message: 'Only the citizen who submitted this complaint can verify its resolution.',
    };
  }

  if (doc.status !== 'awaiting_verification') {
    return {
      ok: false,
      status: 400,
      message: 'This complaint is not currently awaiting citizen verification.',
    };
  }

  const now = new Date();
  if (decision === 'confirm') {
    await updateComplaint(doc._id, {
      status: 'resolved',
      citizen_verified: true,
      citizen_verified_at: now,
      citizen_verification_feedback: feedback,
      resolved_at: now,
    });

    await addComplaintUpdate({
      complaint_object_id: doc._id,
      status: 'resolved',
      message: feedback
        ? `Citizen verified and confirmed resolution: ${feedback}`
        : 'Citizen verified and confirmed the issue is resolved.',
      updated_by_id: user._id,
      updated_by_name: user.full_name,
      updated_by_role: 'citizen',
      created_at: now,
    });

    await createNotification({
      userId: user._id,
      title: `Case Closed & Verified (${doc.complaint_id})`,
      message: `Thank you! "${doc.title}" has been marked fully resolved after your verification.`,
      type: 'success',
      complaintId: doc.complaint_id,
      complaintObjectId: doc._id,
    });
  } else {
    const reopenCount = Number(doc.reopen_count || 0) + 1;
    await updateComplaint(doc._id, {
      status: 'reopened',
      citizen_verified: false,
      citizen_verification_feedback: feedback,
      reopen_count: reopenCount,
      resolved_at: null,
    });

    await addComplaintUpdate({
      complaint_object_id: doc._id,
      status: 'reopened',
      message: feedback
        ? `Citizen rejected closure and reopened complaint: ${feedback}`
        : 'Citizen reported the issue is not yet resolved and reopened the case.',
      updated_by_id: user._id,
      updated_by_name: user.full_name,
      updated_by_role: 'citizen',
      created_at: now,
    });

    // Notify all active admins about reopened complaint
    const { users: admins } = await listUsers({ role: 'admin', limit: 25 });
    await Promise.all(
      admins.map((admin) =>
        createNotification({
          userId: admin._id,
          title: `Complaint Reopened (${doc.complaint_id})`,
          message: `${user.full_name} reopened "${doc.title}" after inspection.${feedback ? ` Reason: ${feedback}` : ''}`,
          type: 'warning',
          complaintId: doc.complaint_id,
          complaintObjectId: doc._id,
        })
      )
    );
  }

  const refreshed = await findComplaintByObjectId(doc._id);
  return {
    ok: true,
    status: 200,
    message:
      decision === 'confirm'
        ? 'Resolution confirmed! This complaint is now marked as fully resolved.'
        : 'Complaint reopened and escalated back to municipal administrators.',
    data: { complaint: serializeComplaint(refreshed, { includeReporterEmail: true }) },
  };
}

export async function getAdminAnalytics() {
  const [summary, userCounts] = await Promise.all([
    getComplaintAnalyticsSummary(),
    countUsersByRole(),
  ]);
  return { ...summary, users: userCounts };
}

export async function listAllComplaintsForAdmin(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(Math.max(1, parseInt(query.limit, 10) || 50), 200);
  const filters = buildComplaintFilter(query, null);
  const { complaints, total } = await listComplaints(filters, { skip: (page - 1) * limit, limit });
  return {
    complaints: complaints.map((d) => serializeComplaint(d, { includeReporterEmail: true })),
    total,
    page,
    limit,
  };
}
