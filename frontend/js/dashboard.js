/**
 * frontend/js/dashboard.js
 * ------------------------
 * Powers the Citizen Dashboard and Citizen Profile pages.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const page = document.body.dataset.page;
  if (page !== "citizen-dashboard" && page !== "profile") return;

  const user = await window.CivicAuth.requireAuth();
  if (!user) return;

  if (page === "citizen-dashboard") {
    await Promise.all([loadStats(), loadRecentComplaints(), loadNotifications()]);

    document.getElementById("mark-all-read-btn")?.addEventListener("click", async () => {
      try {
        await window.CivicAPI.put("/api/users/notifications/read-all", {});
        window.CivicUI.showToast("All notifications marked as read.", "success");
        await Promise.all([loadStats(), loadNotifications()]);
      } catch (err) {
        window.CivicUI.showToast(err.message, "error");
      }
    });
  }

  if (page === "profile") {
    initProfilePage(user);
  }
});

async function loadStats() {
  try {
    const res = await window.CivicAPI.get("/api/users/stats");
    const stats = res.data?.complaints || {};
    const unread = res.data?.unread_notifications || 0;

    document.getElementById("stat-total").textContent = stats.total ?? 0;
    document.getElementById("stat-pending").textContent =
      (stats.pending ?? 0) + (stats.under_review ?? 0);
    document.getElementById("stat-progress").textContent = stats.in_progress ?? 0;
    document.getElementById("stat-resolved").textContent = stats.resolved ?? 0;

    const badge = document.getElementById("sidebar-notif-badge");
    if (badge) {
      badge.textContent = unread;
      badge.classList.toggle("hidden", unread <= 0);
    }
  } catch (err) {
    window.CivicUI.showToast(err.message || "Failed to load statistics.", "error");
  }
}

async function loadRecentComplaints() {
  const container = document.getElementById("recent-complaints-list");
  if (!container) return;

  try {
    const res = await window.CivicAPI.get("/api/complaints?limit=5");
    const items = res.data?.complaints || [];
    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📋</div>
          <p><strong>No complaints yet</strong></p>
          <p class="text-sm">Spotted a pothole, garbage overflow, or broken streetlight?</p>
          <a href="report-issue.html" class="btn btn-primary btn-sm mt-1">Report Your First Issue</a>
        </div>`;
      return;
    }

    const esc = window.CivicUI.escapeHtml;
    container.innerHTML = `
      <div class="complaint-list">
        ${items
          .map(
            (c) => `
          <div class="complaint-card">
            <div>
              <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <span class="complaint-code">${esc(c.complaint_id)}</span>
                ${window.CivicUI.statusBadge(c.status)}
                ${window.CivicUI.priorityBadge(c.priority)}
              </div>
              <h3 style="font-size:1rem;margin:0.45rem 0 0.25rem;">${esc(c.title)}</h3>
              <div class="complaint-meta">
                <span>${esc(c.category)}</span>
                <span>•</span>
                <span>${esc(window.CivicUI.formatDate(c.created_at, false))}</span>
                ${c.assigned_department_name ? `<span>• ${esc(c.assigned_department_name)}</span>` : ""}
              </div>
            </div>
            <a href="complaint-details.html?id=${encodeURIComponent(c.complaint_id)}" class="btn btn-outline btn-sm">Track</a>
          </div>`
          )
          .join("")}
      </div>`;
  } catch (err) {
    container.innerHTML = `<div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div>`;
  }
}

async function loadNotifications() {
  const container = document.getElementById("notifications-list");
  if (!container) return;

  try {
    const res = await window.CivicAPI.get("/api/users/notifications");
    const items = res.data?.notifications || [];
    if (items.length === 0) {
      container.innerHTML = `<div class="empty-state"><p class="text-sm">You're all caught up! Updates will appear here.</p></div>`;
      return;
    }

    const esc = window.CivicUI.escapeHtml;
    container.innerHTML = `
      <div class="notification-list">
        ${items
          .slice(0, 8)
          .map(
            (n) => `
          <div class="notification-item ${n.is_read ? "" : "unread"}">
            <strong>${esc(n.title)}</strong>
            <div>${esc(n.message)}</div>
            <div class="notification-time">
              ${esc(window.CivicUI.formatDate(n.created_at))}
              ${
                n.complaint_id
                  ? ` • <a href="complaint-details.html?id=${encodeURIComponent(n.complaint_id)}" style="color:#0f766e;font-weight:600;">View</a>`
                  : ""
              }
            </div>
          </div>`
          )
          .join("")}
      </div>`;
  } catch (err) {
    container.innerHTML = `<div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div>`;
  }
}

function initProfilePage(user) {
  document.getElementById("full-name").value = user.full_name || "";
  document.getElementById("email").value = user.email || "";
  document.getElementById("phone").value = user.phone || "";
  document.getElementById("address").value = user.address || "";
  document.getElementById("role-display").textContent = user.role === "admin" ? "Administrator" : "Citizen";
  document.getElementById("joined-display").textContent = window.CivicUI.formatDate(user.created_at, false);

  const profileForm = document.getElementById("profile-form");
  const profileBtn = document.getElementById("save-profile-btn");

  profileForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    window.CivicUI.clearAlert("profile-alert");
    window.CivicUI.setButtonLoading(profileBtn, true, "Saving...");
    try {
      const res = await window.CivicAPI.put("/api/users/profile", {
        full_name: document.getElementById("full-name").value.trim(),
        phone: document.getElementById("phone").value.trim(),
        address: document.getElementById("address").value.trim(),
      });
      window.CivicAuth.populateUserChrome(res.data.user);
      window.CivicUI.showAlert("profile-alert", "Profile updated successfully.", "success");
    } catch (err) {
      window.CivicUI.showAlert("profile-alert", err.message || "Update failed.");
    } finally {
      window.CivicUI.setButtonLoading(profileBtn, false);
    }
  });

  const passwordForm = document.getElementById("password-form");
  const passwordBtn = document.getElementById("change-password-btn");

  passwordForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    window.CivicUI.clearAlert("password-alert");
    const current_password = document.getElementById("current-password").value;
    const new_password = document.getElementById("new-password").value;
    const confirm_password = document.getElementById("confirm-new-password").value;

    if (new_password !== confirm_password) {
      window.CivicUI.showAlert("password-alert", "New passwords do not match.");
      return;
    }

    window.CivicUI.setButtonLoading(passwordBtn, true, "Updating...");
    try {
      const res = await window.CivicAPI.put("/api/users/password", {
        current_password,
        new_password,
      });
      window.CivicUI.showAlert("password-alert", res.message, "success");
      passwordForm.reset();
    } catch (err) {
      window.CivicUI.showAlert("password-alert", err.message || "Password update failed.");
    } finally {
      window.CivicUI.setButtonLoading(passwordBtn, false);
    }
  });
}
