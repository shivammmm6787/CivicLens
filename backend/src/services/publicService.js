/**
 * backend/src/services/publicService.js
 * -------------------------------------
 * Strictly real MongoDB aggregations and anonymized public data for the
 * landing page, live map, news, and transparency reports.
 */
import {
  getComplaintAnalyticsSummary,
  listComplaints,
} from '../../../database/collections/complaints.js';
import { listDepartments } from '../../../database/collections/departments.js';
import { listNewsArticles } from '../../../database/collections/news.js';
import { listPublicReports } from '../../../database/collections/reports.js';
import { countUsersByRole } from '../../../database/collections/users.js';
import {
  serializeDepartment,
  serializeNews,
  serializePublicSnapshot,
  serializeReport,
} from '../utils/serializers.js';

export async function getPublicStats() {
  const [summary, users, departments] = await Promise.all([
    getComplaintAnalyticsSummary(),
    countUsersByRole(),
    listDepartments(),
  ]);

  return {
    total_complaints: summary.total,
    active_cases: summary.active_cases,
    resolved_complaints: summary.resolved,
    resolution_rate: summary.resolution_rate,
    avg_resolution_hours: summary.avg_resolution_hours,
    citizen_verified_count: summary.citizen_verified_count,
    registered_citizens: users.citizens,
    departments_count: departments.length,
    by_category: summary.by_category,
    by_status: summary.by_status,
  };
}

export async function getPublicSnapshots(limit = 6) {
  const { complaints } = await listComplaints({}, { skip: 0, limit: Math.min(limit, 24) });
  return complaints.map(serializePublicSnapshot);
}

export async function getPublicMapPoints(limit = 200) {
  const { complaints } = await listComplaints({}, { skip: 0, limit: Math.min(limit, 300) });
  return complaints
    .filter((d) => Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude)))
    .map(serializePublicSnapshot);
}

export async function getPublicDepartments() {
  const depts = await listDepartments();
  return depts.map(serializeDepartment);
}

export async function getPublicNewsList(limit = 12) {
  const docs = await listNewsArticles({ publishedOnly: true, limit });
  return docs.map(serializeNews);
}

export async function getPublicReportsList(limit = 12) {
  const docs = await listPublicReports({ publishedOnly: true, limit });
  return docs.map(serializeReport);
}
