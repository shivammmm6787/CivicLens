/**
 * frontend/js/auth.js
 * -------------------
 * Server-verified authentication guards and logout handling.
 * Every protected page asks the Flask backend `GET /api/auth/me` who is logged
 * in. localStorage is NEVER used for authentication.
 */

(function () {
  function getPagePath(filename) {
    const inPages = window.location.pathname.includes("/pages/");
    return inPages ? filename : `pages/${filename}`;
  }

  async function getCurrentUser() {
    try {
      const res = await window.CivicAPI.get("/api/auth/me");
      return res.data?.user || null;
    } catch (err) {
      if (err.status === 401) return null;
      throw err;
    }
  }

  function populateUserChrome(user) {
    document.querySelectorAll("[data-user-name]").forEach((el) => {
      el.textContent = user.full_name || "Citizen";
    });
    document.querySelectorAll("[data-user-email]").forEach((el) => {
      el.textContent = user.email || "";
    });
    document.querySelectorAll("[data-user-role]").forEach((el) => {
      el.textContent = user.role === "admin" ? "Administrator" : "Citizen";
    });
    document.querySelectorAll("[data-admin-only]").forEach((el) => {
      el.classList.toggle("hidden", user.role !== "admin");
    });
  }

  function bindLogoutButtons() {
    document.querySelectorAll("[data-logout-btn]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        try {
          await window.CivicAPI.post("/api/auth/logout", {});
        } catch (_err) {
          // Proceed to login screen even if session already expired.
        }
        window.CivicAPI.clearCsrfToken();
        window.location.href = getPagePath("login.html");
      });
    });
  }

  async function requireAuth(options = {}) {
    const { requiredRole = null } = options;
    try {
      const user = await getCurrentUser();
      if (!user) {
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.href = `${getPagePath("login.html")}?next=${next}`;
        return null;
      }
      if (requiredRole && user.role !== requiredRole) {
        window.location.href = getPagePath(
          user.role === "admin" ? "admin-dashboard.html" : "citizen-dashboard.html"
        );
        return null;
      }
      populateUserChrome(user);
      bindLogoutButtons();
      return user;
    } catch (err) {
      window.CivicUI?.showToast(
        err.message || "Unable to verify session with backend.",
        "error"
      );
      return null;
    }
  }

  async function redirectIfAuthenticated() {
    try {
      const user = await getCurrentUser();
      if (user) {
        window.location.href = getPagePath(
          user.role === "admin" ? "admin-dashboard.html" : "citizen-dashboard.html"
        );
      }
    } catch (_err) {
      // Remain on auth page if backend check fails.
    }
  }

  window.CivicAuth = {
    getCurrentUser,
    requireAuth,
    redirectIfAuthenticated,
    populateUserChrome,
    bindLogoutButtons,
  };
})();
