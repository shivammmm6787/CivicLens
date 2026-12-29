/**
 * frontend/js/api.js
 * ------------------
 * Central HTTP client wrapping the Fetch API.
 *
 * Responsibilities:
 * 1. Sends session cookies automatically (`credentials: "include"`).
 * 2. Fetches and attaches the server-issued `X-CSRF-Token` header on all
 *    state-changing requests (POST, PUT, PATCH, DELETE).
 * 3. Parses JSON consistently and throws clean ApiError objects on failure.
 *
 * Notice: No auth tokens or user roles are stored in localStorage!
 */

(function () {
  function detectApiBaseUrl() {
    if (window.CIVICLENS_API_BASE) {
      return window.CIVICLENS_API_BASE.replace(/\/$/, "");
    }
    const { protocol, hostname, port } = window.location;
    // If served directly from Flask (e.g. http://127.0.0.1:5000), use same-origin.
    if (port === "5000" || (!hostname.includes("localhost") && hostname !== "127.0.0.1" && protocol === "https:")) {
      return "";
    }
    // Keep hostname matched (127.0.0.1 vs localhost) so browser cookies apply correctly.
    const apiHost = hostname || "127.0.0.1";
    return `http://${apiHost}:5000`;
  }

  const API_BASE_URL = detectApiBaseUrl();
  let cachedCsrfToken = null;

  class ApiError extends Error {
    constructor(message, status, data = null) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.data = data;
    }
  }

  async function ensureCsrfToken(forceRefresh = false) {
    if (cachedCsrfToken && !forceRefresh) {
      return cachedCsrfToken;
    }
    const response = await fetch(`${API_BASE_URL}/api/auth/csrf-token`, {
      method: "GET",
      credentials: "include",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.data?.csrf_token) {
      throw new ApiError(body.message || "Could not initialize security token.", response.status, body);
    }
    cachedCsrfToken = body.data.csrf_token;
    return cachedCsrfToken;
  }

  function setCsrfToken(token) {
    if (token) cachedCsrfToken = token;
  }

  function clearCsrfToken() {
    cachedCsrfToken = null;
  }

  function resolveAssetUrl(path) {
    if (!path) return "";
    if (path.startsWith("http://") || path.startsWith("https://")) return path;
    return `${API_BASE_URL}${path}`;
  }

  async function request(endpoint, options = {}, _retried = false) {
    const method = (options.method || "GET").toUpperCase();
    const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    const headers = new Headers(options.headers || {});

    let body = options.body;
    const isFormData = body instanceof FormData;
    if (body && !isFormData && typeof body === "object") {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }

    if (isMutating) {
      const token = await ensureCsrfToken();
      headers.set("X-CSRF-Token", token);
    }

    let response;
    try {
      response = await fetch(`${API_BASE_URL}${endpoint}`, {
        method,
        headers,
        body,
        credentials: "include",
      });
    } catch (_networkErr) {
      throw new ApiError(
        "Unable to reach the CivicLens backend server. Make sure Flask is running on port 5000.",
        0
      );
    }

    const data = await response.json().catch(() => ({}));

    // If session rotated or restarted and CSRF token became stale, refresh once and retry.
    if (
      response.status === 403 &&
      !_retried &&
      isMutating &&
      typeof data.message === "string" &&
      data.message.toLowerCase().includes("csrf")
    ) {
      await ensureCsrfToken(true);
      return request(endpoint, options, true);
    }

    if (!response.ok || data.success === false) {
      throw new ApiError(
        data.message || `Request failed with status ${response.status}`,
        response.status,
        data
      );
    }

    if (data.data?.csrf_token) {
      setCsrfToken(data.data.csrf_token);
    }

    return data;
  }

  window.CivicAPI = {
    API_BASE_URL,
    ApiError,
    ensureCsrfToken,
    setCsrfToken,
    clearCsrfToken,
    resolveAssetUrl,
    get: (url) => request(url, { method: "GET" }),
    post: (url, body) => request(url, { method: "POST", body }),
    put: (url, body) => request(url, { method: "PUT", body }),
    delete: (url) => request(url, { method: "DELETE" }),
  };
})();
