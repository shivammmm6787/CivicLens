/**
 * frontend/js/main.js
 * -------------------
 * Shared UI utilities: safe HTML escaping (XSS defense), toast notifications,
 * inline alerts, date formatting, badge helpers, mobile navigation, and
 * public landing page map initialization.
 */

(function () {
  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function formatDate(isoString, includeTime = true) {
    if (!isoString) return "—";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "—";
    const opts = includeTime
      ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
      : { year: "numeric", month: "short", day: "numeric" };
    return date.toLocaleString(undefined, opts);
  }

  function formatStatusLabel(status) {
    return String(status || "pending").replaceAll("_", " ");
  }

  function statusBadge(status) {
    const safe = escapeHtml(status || "pending");
    return `<span class="badge badge-${safe}">${escapeHtml(formatStatusLabel(status))}</span>`;
  }

  function priorityBadge(priority) {
    const safe = escapeHtml(priority || "medium");
    return `<span class="badge badge-${safe}">${safe}</span>`;
  }

  function ensureToastContainer() {
    let container = document.getElementById("toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "toast-container";
      container.className = "toast-container";
      container.setAttribute("aria-live", "polite");
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, type = "info", durationMs = 4000) {
    const container = ensureToastContainer();
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 0.25s ease";
      setTimeout(() => toast.remove(), 260);
    }, durationMs);
  }

  function showAlert(containerId, message, type = "error") {
    const el = typeof containerId === "string" ? document.getElementById(containerId) : containerId;
    if (!el) return;
    el.innerHTML = `<div class="alert alert-${escapeHtml(type)}" role="alert">${escapeHtml(message)}</div>`;
    el.classList.remove("hidden");
  }

  function clearAlert(containerId) {
    const el = typeof containerId === "string" ? document.getElementById(containerId) : containerId;
    if (!el) return;
    el.innerHTML = "";
    el.classList.add("hidden");
  }

  function setButtonLoading(button, isLoading, loadingText = "Please wait...") {
    if (!button) return;
    if (isLoading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
      }
    }
  }

  function setupNavigation() {
    // Public mobile navbar toggle
    const navToggle = document.getElementById("mobile-menu-btn");
    if (navToggle) {
      navToggle.addEventListener("click", () => {
        document.getElementById("nav-links")?.classList.toggle("open");
        document.getElementById("nav-actions")?.classList.toggle("open");
      });
    }

    // Dashboard sidebar drawer toggle
    const sidebarToggle = document.getElementById("sidebar-toggle");
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (sidebarToggle && sidebar) {
      sidebarToggle.addEventListener("click", () => {
        sidebar.classList.toggle("open");
        backdrop?.classList.toggle("open");
      });
      backdrop?.addEventListener("click", () => {
        sidebar.classList.remove("open");
        backdrop.classList.remove("open");
      });
    }

    // Password show/hide buttons
    document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.togglePassword);
        if (!target) return;
        const isHidden = target.type === "password";
        target.type = isHidden ? "text" : "password";
        btn.textContent = isHidden ? "Hide" : "Show";
      });
    });
  }

  async function initLandingPage() {
    const mapContainer = document.getElementById("public-city-map");
    if (!mapContainer) return;

    // Update navbar if user already has an active server session.
    try {
      const me = await window.CivicAuth?.getCurrentUser();
      const navActions = document.getElementById("nav-actions");
      if (me && navActions) {
        const dashUrl = me.role === "admin" ? "pages/admin-dashboard.html" : "pages/citizen-dashboard.html";
        navActions.innerHTML = `
          <a href="${dashUrl}" class="btn btn-primary btn-sm">Open Dashboard</a>
        `;
      }
    } catch (_err) {
      // Guest viewer
    }

    // Load live anonymized complaints on the public Leaflet map.
    if (window.CivicMap && typeof L !== "undefined") {
      try {
        const res = await window.CivicAPI.get("/api/complaints/public-map");
        const points = res.data?.points || [];
        window.CivicMap.renderIssuesMap("public-city-map", points);
        const countEl = document.getElementById("landing-live-count");
        if (countEl) countEl.textContent = String(points.length);
      } catch (_err) {
        window.CivicMap.renderIssuesMap("public-city-map", []);
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupNavigation();
    if (document.body.dataset.page === "landing") {
      initLandingPage();
    }
  });

  window.CivicUI = {
    escapeHtml,
    formatDate,
    formatStatusLabel,
    statusBadge,
    priorityBadge,
    showToast,
    showAlert,
    clearAlert,
    setButtonLoading,
  };
})();
