/**
 * worker/src/index.js
 * -------------------
 * Cloudflare Worker entrypoint for CivicLens API (`/api/*`).
 * Static frontend files in `./frontend` are served by Cloudflare Assets.
 *
 * Implements same-origin API handling with:
 * - Signed HttpOnly session cookies (`civiclens_session`)
 * - Server-validated CSRF tokens (`X-CSRF-Token`)
 * - Security response headers matching backend/app.py
 *
 * Secrets to configure with `npx wrangler secret put <NAME>`:
 * - SECRET_KEY        (required for signing session/CSRF cookies)
 * - MONGO_URI         (MongoDB Atlas connection string, if using MongoDB)
 * - GEMINI_API_KEY    (optional, for AI routes)
 */

const SESSION_COOKIE_NAME = "civiclens_session";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

const encoder = new TextEncoder();

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(self)",
    ...extraHeaders,
  });
  return new Response(JSON.stringify(payload), { status, headers });
}

function apiSuccess(data = null, message = "Success", status = 200, extraHeaders = {}) {
  return jsonResponse({ success: true, message, data }, status, extraHeaders);
}

function apiError(message = "Request failed.", status = 400, extraHeaders = {}) {
  return jsonResponse({ success: false, message, data: null }, status, extraHeaders);
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomToken(numBytes = 32) {
  const bytes = new Uint8Array(numBytes);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signSession(sessionObj, secret) {
  const payload = base64UrlEncode(encoder.encode(JSON.stringify(sessionObj)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${base64UrlEncode(new Uint8Array(sig))}`;
}

async function verifySession(cookieValue, secret) {
  if (!cookieValue || !cookieValue.includes(".")) return null;
  const [payload, sigB64] = cookieValue.split(".");
  if (!payload || !sigB64) return null;
  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
    if (!valid) return null;
    const decoded = new TextDecoder().decode(base64UrlDecode(payload));
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    cookies[key] = value;
  }
  return cookies;
}

function buildSetCookieHeader(signedValue, isHttps) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${signedValue}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const PBKDF2_ITERATIONS = 100000;

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return `pbkdf2:sha256:${PBKDF2_ITERATIONS}$${base64UrlEncode(salt)}$${base64UrlEncode(new Uint8Array(derived))}`;
}

async function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith("pbkdf2:sha256:")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const iterStr = parts[0].split(":")[2];
  const iterations = parseInt(iterStr, 10) || PBKDF2_ITERATIONS;
  const salt = base64UrlDecode(parts[1]);
  const expectedB64 = parts[2];
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return constantTimeEqual(base64UrlEncode(new Uint8Array(derived)), expectedB64);
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function serializeUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone || "",
    role: row.role || "citizen",
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function buildClearCookieHeader(isHttps) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "Max-Age=0",
    "SameSite=Lax",
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  const allowed = (env.FRONTEND_URL || "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin || allowed.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Vary": "Origin",
    };
  }
  return {};
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    // Only handle /api/* in the Worker; everything else falls through to static assets.
    if (!pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    const corsHeaders = getCorsHeaders(request, env);

    // Handle CORS preflight requests.
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const isHttps = url.protocol === "https:";
    const secret = env.SECRET_KEY;

    // GET /api/health
    if (pathname === "/api/health" && request.method === "GET") {
      return apiSuccess(
        {
          status: secret ? "healthy" : "degraded",
          runtime: "cloudflare-workers",
          secret_configured: Boolean(secret),
          database: {
            configured: Boolean(env.MONGO_URI),
            message: env.MONGO_URI
              ? "MONGO_URI secret is configured."
              : "MONGO_URI secret is not configured yet.",
          },
          ai_configured: Boolean(env.GEMINI_API_KEY),
          environment: env.ENV || "production",
        },
        "CivicLens Worker API is running.",
        200,
        corsHeaders
      );
    }

    if (!secret) {
      return apiError(
        "Server SECRET_KEY is not configured. Run: npx wrangler secret put SECRET_KEY",
        500,
        corsHeaders
      );
    }

    const cookies = parseCookies(request.headers.get("Cookie"));
    const session = (await verifySession(cookies[SESSION_COOKIE_NAME], secret)) || {};

    // GET /api/auth/csrf-token
    if (pathname === "/api/auth/csrf-token" && request.method === "GET") {
      let csrfToken = session.csrf_token;
      const headers = { ...corsHeaders };
      if (!csrfToken) {
        csrfToken = randomToken(32);
        const nextSession = { ...session, csrf_token: csrfToken };
        const signed = await signSession(nextSession, secret);
        headers["Set-Cookie"] = buildSetCookieHeader(signed, isHttps);
      }
      return apiSuccess({ csrf_token: csrfToken }, "CSRF token ready.", 200, headers);
    }

    // CSRF protection for all mutating auth endpoints.
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      const provided = request.headers.get("X-CSRF-Token") || "";
      if (!session.csrf_token || !constantTimeEqual(session.csrf_token, provided)) {
        return apiError(
          "Invalid or missing CSRF token. Refresh the page and try again.",
          403,
          corsHeaders
        );
      }
    }

    // POST /api/auth/logout
    if (pathname === "/api/auth/logout" && request.method === "POST") {
      return apiSuccess(null, "Signed out successfully.", 200, {
        ...corsHeaders,
        "Set-Cookie": buildClearCookieHeader(isHttps),
      });
    }

    // Ensure D1 binding is present for database-backed routes.
    if (!env.DB) {
      return apiError("Database binding DB is not configured.", 500, corsHeaders);
    }

    // POST /api/auth/register
    if (pathname === "/api/auth/register" && request.method === "POST") {
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const fullName = String(payload.full_name || payload.name || "").trim();
      const email = normalizeEmail(payload.email);
      const phone = String(payload.phone || "").trim();
      const password = String(payload.password || "");

      if (fullName.length < 2) {
        return apiError("Full name must be at least 2 characters.", 400, corsHeaders);
      }
      if (!isValidEmail(email)) {
        return apiError("Please provide a valid email address.", 400, corsHeaders);
      }
      if (password.length < 8) {
        return apiError("Password must be at least 8 characters long.", 400, corsHeaders);
      }

      const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
      if (existing) {
        return apiError("An account with this email already exists.", 409, corsHeaders);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const pwHash = await hashPassword(password);

      await env.DB.prepare(
        "INSERT INTO users (id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'citizen', 1, ?, ?)"
      )
        .bind(id, fullName, email, phone, pwHash, now, now)
        .run();

      const user = {
        id,
        full_name: fullName,
        email,
        phone,
        role: "citizen",
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      const newCsrf = randomToken(32);
      const signed = await signSession({ user_id: id, csrf_token: newCsrf }, secret);

      return apiSuccess(
        { user, csrf_token: newCsrf },
        "Account created successfully.",
        201,
        {
          ...corsHeaders,
          "Set-Cookie": buildSetCookieHeader(signed, isHttps),
        }
      );
    }

    // POST /api/auth/login
    if (pathname === "/api/auth/login" && request.method === "POST") {
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const email = normalizeEmail(payload.email);
      const password = String(payload.password || "");
      if (!email || !password) {
        return apiError("Email and password are required.", 400, corsHeaders);
      }

      const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
      if (!row || !row.is_active) {
        return apiError("Invalid email or password.", 401, corsHeaders);
      }

      const valid = await verifyPassword(password, row.password_hash);
      if (!valid) {
        return apiError("Invalid email or password.", 401, corsHeaders);
      }

      const newCsrf = randomToken(32);
      const signed = await signSession({ user_id: row.id, csrf_token: newCsrf }, secret);

      return apiSuccess(
        { user: serializeUser(row), csrf_token: newCsrf },
        "Signed in successfully.",
        200,
        {
          ...corsHeaders,
          "Set-Cookie": buildSetCookieHeader(signed, isHttps),
        }
      );
    }

    // GET /api/auth/me
    if (pathname === "/api/auth/me" && request.method === "GET") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(session.user_id).first();
      if (!row || !row.is_active) {
        return apiError("Authentication required. Please sign in.", 401, {
          ...corsHeaders,
          "Set-Cookie": buildClearCookieHeader(isHttps),
        });
      }
      return apiSuccess(
        { user: serializeUser(row), csrf_token: session.csrf_token },
        "Authenticated user loaded.",
        200,
        corsHeaders
      );
    }

    // POST /api/ai/analyze-image (requires authenticated session + CSRF)
    if (pathname === "/api/ai/analyze-image" && request.method === "POST") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const apiKey = (env.GEMINI_API_KEY || "").trim();
      if (!apiKey) {
        return apiError("GEMINI_API_KEY is not configured on the Worker.", 503, corsHeaders);
      }

      const formData = await request.formData().catch(() => null);
      if (!formData) {
        return apiError("Multipart form data with an 'image' field is required.", 400, corsHeaders);
      }
      const imageFile = formData.get("image");
      if (!imageFile || typeof imageFile === "string") {
        return apiError("Please upload an image file.", 400, corsHeaders);
      }
      if (imageFile.size > 5 * 1024 * 1024) {
        return apiError("Image must be 5 MB or smaller.", 400, corsHeaders);
      }

      const mimeType = imageFile.type || "image/jpeg";
      const arrayBuf = await imageFile.arrayBuffer();
      const base64Image = base64UrlEncode(new Uint8Array(arrayBuf))
        .replace(/-/g, "+")
        .replace(/_/g, "/");
      const padLen = (4 - (base64Image.length % 4)) % 4;
      const paddedBase64 = base64Image + "=".repeat(padLen);

      const hint = String(formData.get("hint") || "").trim().slice(0, 300);
      const lat = formData.get("latitude") || "";
      const lng = formData.get("longitude") || "";

      const prompt = [
        "Analyze this civic issue photo and respond with ONLY valid JSON (no markdown fences) matching:",
        '{"title":"short issue title","description":"concise factual description","category":"Road & Potholes|Street Lighting|Sanitation & Waste|Water Supply|Drainage & Flooding|Traffic & Signage|Parks & Public Spaces|Other","priority":"low|medium|high|critical","confidence":0.85,"suggested_department":"department name","reasoning":"brief reason"}',
        hint ? `User hint: ${hint}` : "",
        lat && lng ? `Location coordinates: ${lat}, ${lng}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const model = env.GEMMA_MODEL || env.GEMINI_MODEL || "gemma-4-31b-it";
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: mimeType, data: paddedBase64 } },
                ],
              },
            ],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
          }),
        }
      );

      if (!geminiRes.ok) {
        const errBody = await geminiRes.text().catch(() => "");
        return apiError(
          `AI image analysis failed (${geminiRes.status}). ${errBody.slice(0, 120)}`,
          502,
          corsHeaders
        );
      }

      const geminiJson = await geminiRes.json().catch(() => ({}));
      const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let suggestion;
      try {
        suggestion = JSON.parse(rawText);
      } catch {
        suggestion = {
          title: "Civic Issue Reported",
          description: rawText.slice(0, 500),
          category: "Other",
          priority: "medium",
          confidence: 0.5,
          suggested_department: "Municipal General",
          reasoning: "Parsed fallback from AI response.",
        };
      }

      return apiSuccess(
        { suggestion },
        "AI analysis complete. Review before submitting.",
        200,
        corsHeaders
      );
    }

    // GET /api/complaints/departments (public)
    if (pathname === "/api/complaints/departments" && request.method === "GET") {
      return apiSuccess(
        {
          departments: [
            { id: "roads", name: "Roads & Infrastructure", code: "ROADS", description: "Potholes, road damage, sidewalks", categories: ["Road & Potholes"] },
            { id: "lighting", name: "Street Lighting", code: "LIGHT", description: "Broken streetlights and dark zones", categories: ["Street Lighting"] },
            { id: "sanitation", name: "Sanitation & Waste", code: "SAN", description: "Garbage pickup and cleanliness", categories: ["Sanitation & Waste"] },
            { id: "water", name: "Water Supply", code: "WATER", description: "Leaks and water supply issues", categories: ["Water Supply"] },
            { id: "drainage", name: "Drainage & Flooding", code: "DRAIN", description: "Blocked drains and waterlogging", categories: ["Drainage & Flooding"] },
            { id: "traffic", name: "Traffic & Signage", code: "TRAF", description: "Signals, signs, and markings", categories: ["Traffic & Signage"] },
            { id: "parks", name: "Parks & Public Spaces", code: "PARK", description: "Parks, trees, and benches", categories: ["Parks & Public Spaces"] },
          ],
        },
        "Departments loaded.",
        200,
        corsHeaders
      );
    }

    // GET /api/complaints/public-map (public anonymized map pins)
    if (pathname === "/api/complaints/public-map" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT complaint_id, title, category, status, priority, latitude, longitude, location_address FROM complaints WHERE latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY created_at DESC LIMIT 150"
      ).all();
      return apiSuccess({ points: results || [] }, "Map points loaded.", 200, corsHeaders);
    }

    // POST /api/complaints (authenticated + CSRF)
    if (pathname === "/api/complaints" && request.method === "POST") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const contentType = request.headers.get("Content-Type") || "";
      let body = {};
      if (contentType.includes("multipart/form-data")) {
        const fd = await request.formData().catch(() => null);
        if (!fd) return apiError("Valid form data is required.", 400, corsHeaders);
        for (const [k, v] of fd.entries()) {
          if (typeof v === "string") body[k] = v;
        }
      } else {
        body = await request.json().catch(() => null);
        if (!body || typeof body !== "object") {
          return apiError("Valid form data or JSON body is required.", 400, corsHeaders);
        }
      }

      const title = String(body.title || "").trim().slice(0, 200);
      const description = String(body.description || "").trim().slice(0, 2000);
      if (title.length < 3) {
        return apiError("Title must be at least 3 characters.", 400, corsHeaders);
      }
      if (description.length < 10) {
        return apiError("Description must be at least 10 characters.", 400, corsHeaders);
      }

      const category = String(body.category || "Other").trim();
      const priority = String(body.priority || "medium").trim().toLowerCase();
      const department = String(body.department || body.suggested_department || "Municipal General").trim();
      const locationAddress = String(body.location_address || body.address || "").trim().slice(0, 300);
      const lat = body.latitude !== undefined && body.latitude !== "" ? Number(body.latitude) : null;
      const lng = body.longitude !== undefined && body.longitude !== "" ? Number(body.longitude) : null;

      const userRow = await env.DB.prepare("SELECT full_name FROM users WHERE id = ?").bind(session.user_id).first();
      const id = crypto.randomUUID();
      const complaintId = "CL-" + id.slice(0, 8).toUpperCase();
      const now = new Date().toISOString();

      await env.DB.prepare(
        "INSERT INTO complaints (id, complaint_id, user_id, user_name, title, description, category, priority, status, department, location_address, latitude, longitude, image_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, '', ?, ?)"
      )
        .bind(
          id,
          complaintId,
          session.user_id,
          userRow?.full_name || "",
          title,
          description,
          category,
          priority,
          department,
          locationAddress,
          Number.isFinite(lat) ? lat : null,
          Number.isFinite(lng) ? lng : null,
          now,
          now
        )
        .run();

      const complaint = {
        id,
        complaint_id: complaintId,
        user_id: session.user_id,
        user_name: userRow?.full_name || "",
        title,
        description,
        category,
        priority,
        status: "submitted",
        department,
        location_address: locationAddress,
        latitude: Number.isFinite(lat) ? lat : null,
        longitude: Number.isFinite(lng) ? lng : null,
        image_url: "",
        created_at: now,
        updated_at: now,
      };

      return apiSuccess(
        { complaint },
        "Complaint submitted successfully.",
        201,
        corsHeaders
      );
    }

    // GET /api/complaints (authenticated user's complaints)
    if (pathname === "/api/complaints" && request.method === "GET") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const { results } = await env.DB.prepare(
        "SELECT * FROM complaints WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
      )
        .bind(session.user_id)
        .all();
      const complaints = results || [];
      return apiSuccess(
        {
          complaints,
          pagination: { page: 1, limit: 100, total: complaints.length, pages: 1 },
        },
        "Complaints loaded.",
        200,
        corsHeaders
      );
    }

    // GET /api/users/notifications (authenticated)
    if (pathname === "/api/users/notifications" && request.method === "GET") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      return apiSuccess(
        { notifications: [], unread_count: 0 },
        "Notifications loaded.",
        200,
        corsHeaders
      );
    }

    // POST /api/ai/classify-complaint (authenticated + CSRF)
    if (pathname === "/api/ai/classify-complaint" && request.method === "POST") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const apiKey = (env.GEMINI_API_KEY || "").trim();
      if (!apiKey) {
        return apiError("GEMINI_API_KEY is not configured on the Worker.", 503, corsHeaders);
      }
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const title = String(payload.title || "").trim().slice(0, 200);
      const description = String(payload.description || "").trim().slice(0, 2000);
      if (title.length < 3 && description.length < 10) {
        return apiError("Provide a title or description to classify.", 400, corsHeaders);
      }

      const prompt = [
        "Classify this civic complaint and respond with ONLY valid JSON (no markdown fences) matching:",
        '{"category":"Road & Potholes|Street Lighting|Sanitation & Waste|Water Supply|Drainage & Flooding|Traffic & Signage|Parks & Public Spaces|Other","priority":"low|medium|high|critical","confidence":0.85,"suggested_department":"department name","reasoning":"brief reason"}',
        `Title: ${title}`,
        `Description: ${description}`,
      ].join("\n");

      const model = env.GEMMA_MODEL || env.GEMINI_MODEL || "gemma-4-31b-it";
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
          }),
        }
      );

      if (!geminiRes.ok) {
        const errBody = await geminiRes.text().catch(() => "");
        return apiError(
          `AI classification failed (${geminiRes.status}). ${errBody.slice(0, 120)}`,
          502,
          corsHeaders
        );
      }

      const geminiJson = await geminiRes.json().catch(() => ({}));
      const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let suggestion;
      try {
        suggestion = JSON.parse(rawText);
      } catch {
        suggestion = {
          category: "Other",
          priority: "medium",
          confidence: 0.5,
          suggested_department: "Municipal General",
          reasoning: "Parsed fallback from AI response.",
        };
      }
      return apiSuccess({ suggestion }, "AI classification complete.", 200, corsHeaders);
    }

    // GET /api/complaints/:id and DELETE /api/complaints/:id (authenticated)
    if (pathname.startsWith("/api/complaints/") && !pathname.startsWith("/api/complaints/departments") && !pathname.startsWith("/api/complaints/public-map") && !pathname.startsWith("/api/complaints/uploads/")) {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const identifier = decodeURIComponent(pathname.slice("/api/complaints/".length));
      if (!identifier) {
        return apiError("Complaint ID is required.", 400, corsHeaders);
      }

      if (request.method === "GET") {
        const me = await env.DB.prepare("SELECT role FROM users WHERE id = ?")
          .bind(session.user_id)
          .first();
        const isAdmin = me?.role === "admin";
        const row = isAdmin
          ? await env.DB.prepare(
              "SELECT * FROM complaints WHERE id = ? OR complaint_id = ?"
            )
              .bind(identifier, identifier)
              .first()
          : await env.DB.prepare(
              "SELECT * FROM complaints WHERE (id = ? OR complaint_id = ?) AND user_id = ?"
            )
              .bind(identifier, identifier, session.user_id)
              .first();
        if (!row) {
          return apiError("Complaint not found.", 404, corsHeaders);
        }
        return apiSuccess({ complaint: row, timeline: [] }, "Complaint loaded.", 200, corsHeaders);
      }

      if (request.method === "DELETE") {
        const result = await env.DB.prepare(
          "DELETE FROM complaints WHERE (id = ? OR complaint_id = ?) AND user_id = ?"
        )
          .bind(identifier, identifier, session.user_id)
          .run();
        if (!result.meta || result.meta.changes === 0) {
          return apiError("Complaint not found.", 404, corsHeaders);
        }
        return apiSuccess(null, "Complaint deleted successfully.", 200, corsHeaders);
      }
    }

    // GET /api/users/stats (authenticated)
    if (pathname === "/api/users/stats" && request.method === "GET") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const { results } = await env.DB.prepare(
        "SELECT status, COUNT(*) as count FROM complaints WHERE user_id = ? GROUP BY status"
      )
        .bind(session.user_id)
        .all();
      const stats = { total: 0, submitted: 0, in_progress: 0, resolved: 0, rejected: 0 };
      for (const r of results || []) {
        const c = Number(r.count || 0);
        stats.total += c;
        if (r.status in stats) stats[r.status] = c;
      }
      return apiSuccess({ stats }, "Stats loaded.", 200, corsHeaders);
    }

    // PUT /api/users/notifications/read-all (authenticated + CSRF)
    if (pathname === "/api/users/notifications/read-all" && request.method === "PUT") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      return apiSuccess({ updated: 0 }, "All notifications marked as read.", 200, corsHeaders);
    }

    // PUT /api/users/profile (authenticated + CSRF)
    if (pathname === "/api/users/profile" && request.method === "PUT") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const fullName = String(payload.full_name || payload.name || "").trim();
      const phone = String(payload.phone || "").trim();
      if (fullName.length < 2) {
        return apiError("Full name must be at least 2 characters.", 400, corsHeaders);
      }
      const now = new Date().toISOString();
      await env.DB.prepare("UPDATE users SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?")
        .bind(fullName, phone, now, session.user_id)
        .run();
      const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(session.user_id).first();
      return apiSuccess({ user: serializeUser(row) }, "Profile updated successfully.", 200, corsHeaders);
    }

    // PUT /api/users/password (authenticated + CSRF)
    if (pathname === "/api/users/password" && request.method === "PUT") {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const currentPw = String(payload.current_password || "");
      const newPw = String(payload.new_password || "");
      if (newPw.length < 8) {
        return apiError("New password must be at least 8 characters long.", 400, corsHeaders);
      }
      const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(session.user_id).first();
      if (!row || !(await verifyPassword(currentPw, row.password_hash))) {
        return apiError("Current password is incorrect.", 400, corsHeaders);
      }
      const newHash = await hashPassword(newPw);
      const now = new Date().toISOString();
      await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
        .bind(newHash, now, session.user_id)
        .run();
      return apiSuccess(null, "Password updated successfully.", 200, corsHeaders);
    }

    // POST /api/auth/forgot-password (CSRF protected)
    if (pathname === "/api/auth/forgot-password" && request.method === "POST") {
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return apiError("JSON request body is required.", 400, corsHeaders);
      }
      const email = normalizeEmail(payload.email);
      if (!isValidEmail(email)) {
        return apiError("Please provide a valid email address.", 400, corsHeaders);
      }
      return apiSuccess(
        null,
        "If an account exists for that email, password reset instructions have been queued (email service not configured on Workers).",
        200,
        corsHeaders
      );
    }

    // POST /api/auth/reset-password (CSRF protected)
    if (pathname === "/api/auth/reset-password" && request.method === "POST") {
      return apiError(
        "Password reset via email token is not configured on Cloudflare Workers yet.",
        501,
        corsHeaders
      );
    }

    // Admin routes (require authenticated admin user)
    if (pathname.startsWith("/api/admin/")) {
      if (!session.user_id) {
        return apiError("Authentication required. Please sign in.", 401, corsHeaders);
      }
      const adminRow = await env.DB.prepare("SELECT role, is_active FROM users WHERE id = ?")
        .bind(session.user_id)
        .first();
      if (!adminRow || !adminRow.is_active || adminRow.role !== "admin") {
        return apiError("Administrator access required.", 403, corsHeaders);
      }

      if (pathname === "/api/admin/departments" && request.method === "GET") {
        return apiSuccess(
          {
            departments: [
              { id: "roads", name: "Roads & Infrastructure", code: "ROADS", description: "Potholes, road damage, sidewalks", categories: ["Road & Potholes"] },
              { id: "lighting", name: "Street Lighting", code: "LIGHT", description: "Broken streetlights and dark zones", categories: ["Street Lighting"] },
              { id: "sanitation", name: "Sanitation & Waste", code: "SAN", description: "Garbage pickup and cleanliness", categories: ["Sanitation & Waste"] },
              { id: "water", name: "Water Supply", code: "WATER", description: "Leaks and water supply issues", categories: ["Water Supply"] },
              { id: "drainage", name: "Drainage & Flooding", code: "DRAIN", description: "Blocked drains and waterlogging", categories: ["Drainage & Flooding"] },
              { id: "traffic", name: "Traffic & Signage", code: "TRAF", description: "Signals, signs, and markings", categories: ["Traffic & Signage"] },
              { id: "parks", name: "Parks & Public Spaces", code: "PARK", description: "Parks, trees, and benches", categories: ["Parks & Public Spaces"] },
            ],
          },
          "Departments loaded.",
          200,
          corsHeaders
        );
      }

      if (pathname === "/api/admin/analytics" && request.method === "GET") {
        const { results: statusRows } = await env.DB.prepare(
          "SELECT status, COUNT(*) as count FROM complaints GROUP BY status"
        ).all();
        const { results: catRows } = await env.DB.prepare(
          "SELECT category, COUNT(*) as count FROM complaints GROUP BY category"
        ).all();
        const userCountRow = await env.DB.prepare("SELECT COUNT(*) as count FROM users").first();
        const citizenCountRow = await env.DB.prepare(
          "SELECT COUNT(*) as count FROM users WHERE role = 'citizen'"
        ).first();
        const byStatus = {};
        let totalComplaints = 0;
        for (const r of statusRows || []) {
          const c = Number(r.count || 0);
          byStatus[r.status] = c;
          totalComplaints += c;
        }
        const byCategory = {};
        for (const r of catRows || []) {
          byCategory[r.category] = Number(r.count || 0);
        }
        const resolvedCount = Number(byStatus.resolved || 0);
        const resolutionRate = totalComplaints > 0 ? Math.round((resolvedCount / totalComplaints) * 100) : 0;
        return apiSuccess(
          {
            complaints: {
              total: totalComplaints,
              by_status: byStatus,
              by_category: byCategory,
              resolution_rate: resolutionRate,
            },
            users: {
              total: Number(userCountRow?.count || 0),
              citizens: Number(citizenCountRow?.count || 0),
            },
          },
          "Analytics loaded.",
          200,
          corsHeaders
        );
      }

      if (pathname === "/api/admin/complaints" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT * FROM complaints ORDER BY created_at DESC LIMIT 200"
        ).all();
        return apiSuccess({ complaints: results || [] }, "Complaints loaded.", 200, corsHeaders);
      }

      if (pathname === "/api/admin/users" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT id, full_name, email, phone, role, is_active, created_at, updated_at FROM users ORDER BY created_at DESC LIMIT 200"
        ).all();
        return apiSuccess(
          { users: (results || []).map(serializeUser) },
          "Users loaded.",
          200,
          corsHeaders
        );
      }

      const userStatusMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
      if (userStatusMatch && request.method === "PUT") {
        const targetId = decodeURIComponent(userStatusMatch[1]);
        const payload = await request.json().catch(() => null);
        const isActive = payload?.is_active ? 1 : 0;
        const now = new Date().toISOString();
        await env.DB.prepare("UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?")
          .bind(isActive, now, targetId)
          .run();
        return apiSuccess({ id: targetId, is_active: Boolean(isActive) }, "User status updated.", 200, corsHeaders);
      }

      const assignMatch = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/assign$/);
      if (assignMatch && request.method === "PUT") {
        const targetId = decodeURIComponent(assignMatch[1]);
        const payload = await request.json().catch(() => null);
        const department = String(payload?.department || "Municipal General").trim();
        const now = new Date().toISOString();
        await env.DB.prepare(
          "UPDATE complaints SET department = ?, updated_at = ? WHERE id = ? OR complaint_id = ?"
        )
          .bind(department, now, targetId, targetId)
          .run();
        return apiSuccess({ id: targetId, department }, "Complaint assigned.", 200, corsHeaders);
      }

      const statusMatch = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
      if (statusMatch && request.method === "PUT") {
        const targetId = decodeURIComponent(statusMatch[1]);
        const payload = await request.json().catch(() => null);
        const status = String(payload?.status || "").trim().toLowerCase();
        if (!["submitted", "in_progress", "resolved", "rejected"].includes(status)) {
          return apiError("Invalid complaint status.", 400, corsHeaders);
        }
        const now = new Date().toISOString();
        await env.DB.prepare(
          "UPDATE complaints SET status = ?, updated_at = ? WHERE id = ? OR complaint_id = ?"
        )
          .bind(status, now, targetId, targetId)
          .run();
        return apiSuccess({ id: targetId, status }, "Complaint status updated.", 200, corsHeaders);
      }
    }

    // Remaining API routes not yet migrated from Flask to Cloudflare Workers.
    return apiError(
      "Endpoint not yet migrated to Cloudflare Workers: " + pathname,
      501,
      corsHeaders
    );
  },
};
