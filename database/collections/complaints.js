/**
 * database/collections/complaints.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'complaints';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function createComplaint(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function findComplaintByObjectId(id, db) {
  return col(db).findOne({ _id: toOid(id) });
}

export async function findComplaintByCode(code, db) {
  return col(db).findOne({ complaint_id: String(code || '').trim().toUpperCase() });
}

export async function listComplaints(filters = {}, { skip = 0, limit = 50 } = {}, db) {
  const c = col(db);
  const total = await c.countDocuments(filters);
  const docs = await c
    .find(filters)
    .sort({ created_at: -1 })
    .skip(Math.max(0, skip))
    .limit(Math.min(Math.max(1, limit), 200))
    .toArray();
  return { complaints: docs, total };
}

export async function updateComplaint(id, updates, db) {
  const res = await col(db).updateOne(
    { _id: toOid(id) },
    { $set: { ...updates, updated_at: new Date() } }
  );
  return res.matchedCount > 0;
}

export async function deleteComplaint(id, db) {
  const res = await col(db).deleteOne({ _id: toOid(id) });
  return res.deletedCount > 0;
}

export async function findNearbyOpenComplaints(
  { latitude, longitude, latDelta = 0.005, lngDelta = 0.005, category = null, limit = 25 },
  db
) {
  const query = {
    status: { $in: ['pending', 'under_review', 'in_progress', 'awaiting_verification', 'reopened'] },
    latitude: { $gte: latitude - latDelta, $lte: latitude + latDelta },
    longitude: { $gte: longitude - lngDelta, $lte: longitude + lngDelta },
  };
  if (category) {
    query.category = category;
  }
  return col(db).find(query).sort({ created_at: -1 }).limit(limit).toArray();
}

export async function countUserComplaints(userId, db) {
  const oid = toOid(userId);
  const c = col(db);
  const [total, pending, under_review, in_progress, awaiting_verification, resolved, reopened, rejected] =
    await Promise.all([
      c.countDocuments({ user_id: oid }),
      c.countDocuments({ user_id: oid, status: 'pending' }),
      c.countDocuments({ user_id: oid, status: 'under_review' }),
      c.countDocuments({ user_id: oid, status: 'in_progress' }),
      c.countDocuments({ user_id: oid, status: 'awaiting_verification' }),
      c.countDocuments({ user_id: oid, status: 'resolved' }),
      c.countDocuments({ user_id: oid, status: 'reopened' }),
      c.countDocuments({ user_id: oid, status: 'rejected' }),
    ]);
  return {
    total,
    pending,
    under_review,
    in_progress,
    awaiting_verification,
    resolved,
    reopened,
    rejected,
  };
}

export async function getComplaintAnalyticsSummary(db) {
  const allDocs = await col(db)
    .find(
      {},
      {
        projection: {
          status: 1,
          category: 1,
          priority: 1,
          created_at: 1,
          resolved_at: 1,
          citizen_verified: 1,
          reopen_count: 1,
        },
      }
    )
    .toArray();

  const byStatus = {
    pending: 0,
    under_review: 0,
    in_progress: 0,
    awaiting_verification: 0,
    resolved: 0,
    reopened: 0,
    rejected: 0,
  };
  const byCategory = {};
  const byCategoryResolved = {};
  const byPriority = { low: 0, medium: 0, high: 0, critical: 0 };
  const byMonth = {};
  const byMonthResolved = {};

  let resolutionHoursTotal = 0;
  let resolutionHoursCount = 0;
  let citizenVerifiedCount = 0;
  let totalReopens = 0;

  for (const doc of allDocs) {
    const st = doc.status || 'pending';
    byStatus[st] = (byStatus[st] || 0) + 1;

    const cat = doc.category || 'Other';
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    if (st === 'resolved') {
      byCategoryResolved[cat] = (byCategoryResolved[cat] || 0) + 1;
    }

    const pr = doc.priority || 'medium';
    byPriority[pr] = (byPriority[pr] || 0) + 1;

    if (doc.created_at) {
      const d = doc.created_at instanceof Date ? doc.created_at : new Date(doc.created_at);
      if (!Number.isNaN(d.getTime())) {
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        byMonth[key] = (byMonth[key] || 0) + 1;
        if (st === 'resolved') {
          byMonthResolved[key] = (byMonthResolved[key] || 0) + 1;
        }
      }
    }

    if (st === 'resolved' && doc.created_at && doc.resolved_at) {
      const start = doc.created_at instanceof Date ? doc.created_at : new Date(doc.created_at);
      const end = doc.resolved_at instanceof Date ? doc.resolved_at : new Date(doc.resolved_at);
      const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
      if (hours >= 0 && Number.isFinite(hours)) {
        resolutionHoursTotal += hours;
        resolutionHoursCount += 1;
      }
    }

    if (doc.citizen_verified) citizenVerifiedCount += 1;
    if (doc.reopen_count) totalReopens += Number(doc.reopen_count) || 0;
  }

  const total = allDocs.length;
  const resolved = byStatus.resolved || 0;
  const inProgress = (byStatus.under_review || 0) + (byStatus.in_progress || 0) + (byStatus.reopened || 0);
  const resolutionRate = total > 0 ? Math.round((resolved / total) * 1000) / 10 : 0;
  const avgResolutionHours =
    resolutionHoursCount > 0
      ? Math.round((resolutionHoursTotal / resolutionHoursCount) * 10) / 10
      : null;

  const sortedMonths = Object.keys(byMonth).sort();
  const monthlySeries = sortedMonths.map((month) => ({
    month,
    reported: byMonth[month] || 0,
    resolved: byMonthResolved[month] || 0,
  }));

  const categorySeries = Object.keys(byCategory)
    .sort((a, b) => byCategory[b] - byCategory[a])
    .map((category) => ({
      category,
      total: byCategory[category],
      resolved: byCategoryResolved[category] || 0,
    }));

  return {
    total,
    active_cases: inProgress + (byStatus.pending || 0) + (byStatus.awaiting_verification || 0),
    resolved,
    resolution_rate: resolutionRate,
    avg_resolution_hours: avgResolutionHours,
    citizen_verified_count: citizenVerifiedCount,
    total_reopens: totalReopens,
    by_status: byStatus,
    by_category: byCategory,
    by_priority: byPriority,
    by_month: Object.fromEntries(sortedMonths.map((k) => [k, byMonth[k]])),
    monthly_series: monthlySeries,
    category_series: categorySeries,
  };
}
