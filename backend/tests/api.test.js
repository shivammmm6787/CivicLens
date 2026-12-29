/**
 * backend/tests/api.test.js
 * -------------------------
 * Automated integration tests using Node's built-in test runner + supertest
 * against an isolated in-memory MongoDB double.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { clearDbOverride, setDbOverride } from '../../database/connection.js';
import { seedDefaultDepartments } from '../../database/collections/departments.js';
import { createUser } from '../../database/collections/users.js';
import { createApp } from '../src/app.js';
import { assertValidGemma4Model } from '../src/config.js';
import { hashPassword } from '../src/utils/crypto.js';
import { createMemoryDb } from './memoryDb.js';

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cf00000301010018dd8d180000000049454e44ae426082',
  'hex'
);

async function getCsrf(agent) {
  const res = await agent.get('/api/auth/csrf-token');
  assert.equal(res.status, 200);
  return res.body.data.csrf_token;
}

describe('CivicLens Express API & Gemma 4 integration', () => {
  let db;
  let tmpUploadDir;
  let app;

  beforeEach(async () => {
    db = createMemoryDb();
    setDbOverride(db);
    await seedDefaultDepartments(db);
    tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'civiclens-test-'));

    ({ app } = createApp({
      configOverrides: {
        env: 'test',
        gemmaModel: 'gemma-4-31b-it',
        googleApiKey: '',
        uploadDir: tmpUploadDir,
      },
    }));
  });

  afterEach(() => {
    clearDbOverride();
    if (tmpUploadDir && fs.existsSync(tmpUploadDir)) {
      fs.rmSync(tmpUploadDir, { recursive: true, force: true });
    }
  });

  it('strictly rejects Gemini Flash/Pro model IDs and allows Gemma 4 only', () => {
    assert.equal(assertValidGemma4Model('gemma-4-31b-it'), 'gemma-4-31b-it');
    assert.equal(assertValidGemma4Model('gemma-4-26b-a4b-it'), 'gemma-4-26b-a4b-it');
    assert.throws(() => assertValidGemma4Model('gemini-2.5-flash'), /disallowed/i);
    assert.throws(() => assertValidGemma4Model('gemini-2.5-pro'), /disallowed/i);
    assert.throws(() => assertValidGemma4Model('gemini-1.5-flash'), /disallowed/i);
  });

  it('returns real empty DB stats without hardcoded demo numbers', async () => {
    const res = await request(app).get('/api/public/stats');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.total_complaints, 0);
    assert.equal(res.body.data.resolved_complaints, 0);
    assert.equal(res.body.data.departments_count, 7);
    assert.equal(res.body.data.registered_citizens, 0);
  });

  it('enforces CSRF, forces citizen role, hashes password, and supports email verification', async () => {
    const agent = request.agent(app);
    const noCsrf = await agent.post('/api/auth/register').send({
      full_name: 'Aarav Sharma',
      email: 'aarav@example.com',
      password: 'Password123',
    });
    assert.equal(noCsrf.status, 403);

    const csrf = await getCsrf(agent);
    const reg = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({
        full_name: 'Aarav Sharma',
        email: 'aarav@example.com',
        password: 'Password123',
        role: 'admin', // attempted privilege escalation
      });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.data.user.role, 'citizen');
    assert.equal(reg.body.data.user.email_verified, false);
    assert.equal('password_hash' in reg.body.data.user, false);

    const stored = await db.collection('users').findOne({ email: 'aarav@example.com' });
    assert.ok(stored.password_hash.startsWith('scrypt:'));
    assert.notEqual(stored.password_hash, 'Password123');
    const verifications = await db.collection('email_verifications').countDocuments({});
    assert.equal(verifications, 1);
  });

  it('returns transparent 503 when Gemma 4 API key is missing (no fake AI response)', async () => {
    const agent = request.agent(app);
    const csrf1 = await getCsrf(agent);
    const reg = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf1)
      .send({ full_name: 'Maya Nair', email: 'maya@example.com', password: 'Password123' });
    const csrf2 = reg.body.data.csrf_token;

    const aiRes = await agent
      .post('/api/ai/analyze-image')
      .set('X-CSRF-Token', csrf2)
      .attach('image', TINY_PNG, 'pothole.png');

    assert.equal(aiRes.status, 503);
    assert.match(aiRes.body.message, /GEMINI_API_KEY/i);
  });

  it('calls Gemma 4 model directly and parses structured output when client is configured', async () => {
    let capturedModel = null;
    const mockGemmaClient = {
      models: {
        async generateContent({ model }) {
          capturedModel = model;
          return {
            text: JSON.stringify({
              issue_detected: true,
              title: 'Large asphalt pothole on lane',
              category: 'Road Potholes',
              description: 'Deep pothole posing risk to two-wheelers and cars.',
              severity: 'high',
              confidence: 0.91,
              reasoning: 'Visible deep depression with cracked asphalt edges.',
              observed_hazards: ['deep depression', 'loose gravel'],
              recommended_action: 'Dispatch road patch team and place warning cones.',
            }),
          };
        },
      },
    };

    const { app: gemmaApp } = createApp({
      configOverrides: {
        env: 'test',
        gemmaModel: 'gemma-4-31b-it',
        uploadDir: tmpUploadDir,
      },
      aiClient: mockGemmaClient,
    });

    const agent = request.agent(gemmaApp);
    const csrf1 = await getCsrf(agent);
    const reg = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf1)
      .send({ full_name: 'Neha Das', email: 'neha@example.com', password: 'Password123' });
    const csrf2 = reg.body.data.csrf_token;

    const aiRes = await agent
      .post('/api/ai/analyze-image')
      .set('X-CSRF-Token', csrf2)
      .field('hint', 'near bus stand')
      .field('latitude', '28.6139')
      .field('longitude', '77.2090')
      .attach('image', TINY_PNG, 'road.png');

    assert.equal(aiRes.status, 200);
    assert.equal(capturedModel, 'gemma-4-31b-it');
    assert.equal(aiRes.body.data.analysis.category, 'Road Potholes');
    assert.equal(aiRes.body.data.analysis.severity, 'high');
    assert.equal(aiRes.body.data.analysis.model, 'gemma-4-31b-it');
  });

  it('rejects fake renamed files disguised as images', async () => {
    const agent = request.agent(app);
    const csrf1 = await getCsrf(agent);
    const reg = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf1)
      .send({ full_name: 'Riya Sen', email: 'riya@example.com', password: 'Password123' });
    const csrf2 = reg.body.data.csrf_token;

    const fakeRes = await agent
      .post('/api/complaints')
      .set('X-CSRF-Token', csrf2)
      .field('title', 'Suspicious upload test')
      .field('description', 'Trying to upload a text file renamed as jpg.')
      .field('category', 'Other')
      .field('latitude', '28.6139')
      .field('longitude', '77.2090')
      .attach('image', Buffer.from('<?php echo "not an image"; ?>'), 'fake.jpg');

    assert.equal(fakeRes.status, 400);
    assert.match(fakeRes.body.message, /JPEG, PNG, and WEBP/i);
  });

  it('enforces citizen ownership, admin RBAC, notifications, and citizen verification before close', async () => {
    // Seed admin directly in DB
    await createUser(
      {
        full_name: 'City Admin',
        email: 'admin@civiclens.test',
        password_hash: hashPassword('AdminPass123'),
        role: 'admin',
        is_active: true,
        email_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      },
      db
    );

    const citizenA = request.agent(app);
    const cACsrf1 = await getCsrf(citizenA);
    const regA = await citizenA
      .post('/api/auth/register')
      .set('X-CSRF-Token', cACsrf1)
      .send({ full_name: 'Citizen A', email: 'a@example.com', password: 'Password123' });
    const cACsrf = regA.body.data.csrf_token;

    // Citizen A submits complaint with valid PNG
    const created = await citizenA
      .post('/api/complaints')
      .set('X-CSRF-Token', cACsrf)
      .field('title', 'Broken streetlight on Elm Road')
      .field('description', 'Entire block has been dark for four nights causing safety concern.')
      .field('category', 'Broken Streetlight')
      .field('priority', 'high')
      .field('latitude', '28.6139')
      .field('longitude', '77.2090')
      .attach('image', TINY_PNG, 'light.png');

    assert.equal(created.status, 201);
    const complaint = created.body.data.complaint;
    const cid = complaint.complaint_id;

    // Citizen B cannot view Citizen A's complaint or image or admin routes
    const citizenB = request.agent(app);
    const cBCsrf1 = await getCsrf(citizenB);
    await citizenB
      .post('/api/auth/register')
      .set('X-CSRF-Token', cBCsrf1)
      .send({ full_name: 'Citizen B', email: 'b@example.com', password: 'Password123' });

    assert.equal((await citizenB.get(`/api/complaints/${cid}`)).status, 403);
    assert.equal((await citizenB.get(complaint.image_url)).status, 403);
    assert.equal((await citizenB.get('/api/admin/complaints')).status, 403);

    // Admin signs in, assigns department, tries to mark 'resolved' -> forced to 'awaiting_verification'
    const admin = request.agent(app);
    const adCsrf1 = await getCsrf(admin);
    const adLogin = await admin
      .post('/api/auth/login')
      .set('X-CSRF-Token', adCsrf1)
      .send({ email: 'admin@civiclens.test', password: 'AdminPass123' });
    const adCsrf = adLogin.body.data.csrf_token;

    const depts = await admin.get('/api/admin/departments');
    const lightingDept = depts.body.data.departments.find((d) => d.code === 'LIGHTING');

    const assigned = await admin
      .put(`/api/admin/complaints/${cid}/assign`)
      .set('X-CSRF-Token', adCsrf)
      .send({ department_id: lightingDept.id });
    assert.equal(assigned.status, 200);

    const statusRes = await admin
      .put(`/api/admin/complaints/${cid}/status`)
      .set('X-CSRF-Token', adCsrf)
      .send({ status: 'resolved', note: 'Replaced lamp bulb and tested.' });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.complaint.status, 'awaiting_verification');

    // Citizen A gets notifications and reopens first, then admin re-submits, then Citizen A confirms
    const notifs = await citizenA.get('/api/users/notifications');
    assert.ok(notifs.body.data.unread_count >= 2);

    const reopenRes = await citizenA
      .post(`/api/complaints/${cid}/verify`)
      .set('X-CSRF-Token', cACsrf)
      .send({ decision: 'reopen', feedback: 'Still flickering after 10 minutes.' });
    assert.equal(reopenRes.status, 200);
    assert.equal(reopenRes.body.data.complaint.status, 'reopened');
    assert.equal(reopenRes.body.data.complaint.reopen_count, 1);

    await admin
      .put(`/api/admin/complaints/${cid}/status`)
      .set('X-CSRF-Token', adCsrf)
      .send({ status: 'awaiting_verification', note: 'Replaced faulty ballast.' });

    const confirmRes = await citizenA
      .post(`/api/complaints/${cid}/verify`)
      .set('X-CSRF-Token', cACsrf)
      .send({ decision: 'confirm', feedback: 'Working brightly now.' });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.data.complaint.status, 'resolved');
    assert.equal(confirmRes.body.data.complaint.citizen_verified, true);

    // Admin analytics reflects the real verified resolution
    const analytics = await admin.get('/api/admin/analytics');
    assert.equal(analytics.status, 200);
    assert.equal(analytics.body.data.total, 1);
    assert.equal(analytics.body.data.resolved, 1);
    assert.equal(analytics.body.data.resolution_rate, 100);
    assert.equal(analytics.body.data.citizen_verified_count, 1);
    assert.equal(analytics.body.data.total_reopens, 1);

    // Admin publishes a news article & report -> visible on public endpoints
    const newsRes = await admin
      .post('/api/admin/news')
      .set('X-CSRF-Token', adCsrf)
      .send({
        title: 'Monsoon Drainage Drive Begins',
        summary: 'City crews are inspecting storm drains ahead of rainfall.',
        category: 'Advisory',
        published: true,
      });
    assert.equal(newsRes.status, 201);

    const pubNews = await request(app).get('/api/public/news');
    assert.equal(pubNews.body.data.articles.length, 1);

    const repRes = await admin
      .post('/api/admin/reports')
      .set('X-CSRF-Token', adCsrf)
      .send({
        title: 'Q4 Civic Accountability Snapshot',
        period: 'Q4 2026',
        summary: 'Published metrics directly from verified MongoDB records.',
        published: true,
      });
    assert.equal(repRes.status, 201);
    assert.equal(repRes.body.data.report.metrics_snapshot.resolved_complaints, 1);
  });
});
