/**
 * frontend/js/admin.js
 * --------------------
 * Powers the Administrator Dashboard:
 * - Analytics KPIs & breakdown bars
 * - All complaints table with search, category & status filters
 * - Status update & department assignment modal
 * - Live city-wide complaints Leaflet map
 * - User management (activate/deactivate accounts)
 */

document.addEventListener("DOMContentLoaded", async () => {
  if (document.body.dataset.page !== "admin-dashboard") return;

  const user = await window.CivicAuth.requireAuth({ requiredRole: "admin" });
  if (!user) return;

  let departments = [];
  let cachedComplaints = [];

  // Tab switching
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll("[data-tab-panel]").forEach((p) => p.classList.add("hidden"));
      btn.classList.add("active");
      const panel = document.querySelector(`[data-tab-panel="${btn.dataset.tab}"]`);
      panel?.classList.remove("hidden");

      if (btn.dataset.tab === "map") {
        window.CivicMap.renderIssuesMap("admin-issues-map", cachedComplaints);
      }
      if (btn.dataset.tab === "users") {
        loadUsers();
      }
    });
  });

  async function loadDepartments() {
    const res = await window.CivicAPI.get("/api/admin/departments");
    departments = res.data?.departments || [];
    const modalDeptSelect = document.getElementById("modal-department");
    if (modalDeptSelect) {
      modalDeptSelect.innerHTML =
        `<option value="">Select department...</option>` +
        departments
          .map((d) => `<option value="${window.CivicUI.escapeHtml(d.id)}">${window.CivicUI.escapeHtml(d.name)}</option>`)
          .join("");
    }
  }

  function renderBars(containerId, obj, total) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
    if (entries.length === 0) {
      container.innerHTML = `<p class="text-sm text-muted">No data yet.</p>`;
      return;
    }
    const esc = window.CivicUI.escapeHtml;
    container.innerHTML = entries
      .map(([label, count]) => {
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return `
          <div class="bar-row">
            <div class="bar-row-head">
              <span style="text-transform:capitalize;">${esc(label.replaceAll("_", " "))}</span>
              <span>${count} (${pct}%)</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
          </div>`;
      })
      .join("");
  }

  async function loadAnalytics() {
    try {
      const res = await window.CivicAPI.get("/api/admin/analytics");
      const c = res.data.complaints;
      const u = res.data.users;

      document.getElementById("kpi-total").textContent = c.total;
      document.getElementById("kpi-pending").textContent =
        (c.by_status.pending || 0) + (c.by_status.under_review || 0);
      document.getElementById("kpi-resolved").textContent = `${c.resolution_rate}%`;
      document.getElementById("kpi-users").textContent = u.citizens;

      renderBars("category-bars", c.by_category, c.total);
      renderBars("status-bars", c.by_status, c.total);
    } catch (err) {
      window.CivicUI.showToast(err.message, "error");
    }
  }

  async function loadComplaints() {
    const tbody = document.getElementById("admin-complaints-tbody");
    const params = new URLSearchParams();
    const search = document.getElementById("admin-search").value.trim();
    const category = document.getElementById("admin-filter-category").value;
    const status = document.getElementById("admin-filter-status").value;
    if (search) params.set("search", search);
    if (category) params.set("category", category);
    if (status) params.set("status", status);

    tbody.innerHTML = `<tr><td colspan="7"><div class="loading-state"><span class="spinner spinner-dark"></span> Loading complaints...</div></td></tr>`;
    try {
      const res = await window.CivicAPI.get(`/api/admin/complaints?${params.toString()}`);
      cachedComplaints = res.data?.complaints || [];
      if (cachedComplaints.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No complaints match your filters.</td></tr>`;
        return;
      }

      const esc = window.CivicUI.escapeHtml;
      tbody.innerHTML = cachedComplaints
        .map(
          (c) => `
          <tr>
            <td><span class="complaint-code">${esc(c.complaint_id)}</span></td>
            <td>
              <strong>${esc(c.title)}</strong>
              <div class="text-sm text-muted">${esc(c.reporter_name)}</div>
            </td>
            <td>${esc(c.category)}</td>
            <td>${window.CivicUI.priorityBadge(c.priority)}</td>
            <td>${window.CivicUI.statusBadge(c.status)}</td>
            <td>${esc(c.assigned_department_name || "Unassigned")}</td>
            <td>
              <div style="display:flex;gap:0.4rem;">
                <button class="btn btn-primary btn-sm" data-manage-id="${esc(c.complaint_id)}">Manage</button>
                <a class="btn btn-outline btn-sm" href="complaint-details.html?id=${encodeURIComponent(c.complaint_id)}">View</a>
              </div>
            </td>
          </tr>`
        )
        .join("");

      tbody.querySelectorAll("[data-manage-id]").forEach((btn) => {
        btn.addEventListener("click", () => openManageModal(btn.dataset.manageId));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  async function loadUsers() {
    const tbody = document.getElementById("admin-users-tbody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5"><div class="loading-state"><span class="spinner spinner-dark"></span> Loading users...</div></td></tr>`;
    try {
      const res = await window.CivicAPI.get("/api/admin/users");
      const users = res.data?.users || [];
      const esc = window.CivicUI.escapeHtml;
      tbody.innerHTML = users
        .map(
          (u) => `
          <tr>
            <td><strong>${esc(u.full_name)}</strong></td>
            <td>${esc(u.email)}</td>
            <td><span class="badge ${u.role === "admin" ? "badge-under_review" : "badge-low"}">${esc(u.role)}</span></td>
            <td><span class="badge ${u.is_active ? "badge-resolved" : "badge-rejected"}">${u.is_active ? "Active" : "Disabled"}</span></td>
            <td>
              ${
                u.id === user.id
                  ? `<span class="text-sm text-muted">Current Admin</span>`
                  : `<button class="btn btn-outline btn-sm" data-toggle-user="${esc(u.id)}" data-next-active="${!u.is_active}">
                      ${u.is_active ? "Deactivate" : "Reactivate"}
                    </button>`
              }
            </td>
          </tr>`
        )
        .join("");

      tbody.querySelectorAll("[data-toggle-user]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await window.CivicAPI.put(`/api/admin/users/${encodeURIComponent(btn.dataset.toggleUser)}/status`, {
              is_active: btn.dataset.nextActive === "true",
            });
            window.CivicUI.showToast("User status updated.", "success");
            loadUsers();
          } catch (err) {
            window.CivicUI.showToast(err.message, "error");
          }
        });
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5"><div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  // Modal management
  const modal = document.getElementById("manage-modal");
  let activeComplaintId = null;

  function openManageModal(complaintId) {
    const c = cachedComplaints.find((item) => item.complaint_id === complaintId);
    if (!c) return;
    activeComplaintId = c.complaint_id;
    document.getElementById("modal-complaint-title").textContent = `${c.complaint_id} — ${c.title}`;
    document.getElementById("modal-status").value = c.status;
    document.getElementById("modal-priority").value = c.priority;
    document.getElementById("modal-department").value = c.assigned_department_id || "";
    document.getElementById("modal-note").value = "";
    modal.classList.remove("hidden");
  }

  function closeModal() {
    modal.classList.add("hidden");
    activeComplaintId = null;
  }

  document.getElementById("modal-close-btn")?.addEventListener("click", closeModal);
  document.getElementById("modal-cancel-btn")?.addEventListener("click", closeModal);

  document.getElementById("manage-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeComplaintId) return;
    const saveBtn = document.getElementById("modal-save-btn");
    const status = document.getElementById("modal-status").value;
    const priority = document.getElementById("modal-priority").value;
    const department_id = document.getElementById("modal-department").value;
    const note = document.getElementById("modal-note").value.trim();

    window.CivicUI.setButtonLoading(saveBtn, true, "Saving...");
    try {
      if (department_id) {
        await window.CivicAPI.put(`/api/admin/complaints/${encodeURIComponent(activeComplaintId)}/assign`, {
          department_id,
          note,
        });
      }
      await window.CivicAPI.put(`/api/admin/complaints/${encodeURIComponent(activeComplaintId)}/status`, {
        status,
        priority,
        note,
      });
      window.CivicUI.showToast("Complaint updated successfully!", "success");
      closeModal();
      await Promise.all([loadAnalytics(), loadComplaints()]);
    } catch (err) {
      window.CivicUI.showToast(err.message, "error");
    } finally {
      window.CivicUI.setButtonLoading(saveBtn, false);
    }
  });

  // Filters
  document.getElementById("admin-filter-btn")?.addEventListener("click", loadComplaints);
  document.getElementById("admin-filter-category")?.addEventListener("change", loadComplaints);
  document.getElementById("admin-filter-status")?.addEventListener("change", loadComplaints);
  document.getElementById("admin-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadComplaints();
  });

  await Promise.all([loadDepartments(), loadAnalytics(), loadComplaints()]);
});
