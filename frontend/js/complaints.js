/**
 * frontend/js/complaints.js
 * -------------------------
 * Handles:
 * 1. Report Issue page (image preview + validation, Gemma 4 AI analysis &
 *    reviewable suggestions, interactive Leaflet picker, GPS detection, submit)
 * 2. My Complaints page (search, category/status filters, tracking links)
 * 3. Complaint Details page (full details, authenticated photo, map, timeline,
 *    edit & delete for pending citizen complaints)
 */

document.addEventListener("DOMContentLoaded", async () => {
  const page = document.body.dataset.page;
  if (!["report-issue", "my-complaints", "complaint-details"].includes(page)) return;

  const user = await window.CivicAuth.requireAuth();
  if (!user) return;

  if (page === "report-issue") initReportIssuePage();
  if (page === "my-complaints") initMyComplaintsPage();
  if (page === "complaint-details") initComplaintDetailsPage(user);
});

function initReportIssuePage() {
  const form = document.getElementById("report-form");
  const imageInput = document.getElementById("image-input");
  const uploadZone = document.getElementById("upload-zone");
  const previewWrap = document.getElementById("image-preview-wrap");
  const previewImg = document.getElementById("image-preview");
  const analyzeBtn = document.getElementById("ai-analyze-btn");
  const classifyBtn = document.getElementById("ai-classify-btn");
  const applyAiBtn = document.getElementById("apply-ai-btn");
  const aiResultBox = document.getElementById("ai-result-box");
  const duplicateBox = document.getElementById("duplicate-warning-box");
  const submitBtn = document.getElementById("submit-complaint-btn");
  const locateBtn = document.getElementById("detect-location-btn");

  let selectedImageFile = null;
  let lastAiSuggestion = null;

  // Set live default reported date/time display
  const dtInput = document.getElementById("reported-datetime");
  if (dtInput) {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    dtInput.value = now.toISOString().slice(0, 16);
  }

  // Initialize Leaflet interactive location picker
  const picker = window.CivicMap.initLocationPicker("report-map", {
    onPick: (lat, lng, address) => {
      document.getElementById("latitude").value = lat;
      document.getElementById("longitude").value = lng;
      if (address) {
        document.getElementById("location-address").value = address;
      }
    },
  });

  locateBtn?.addEventListener("click", async () => {
    if (!picker) return;
    window.CivicUI.setButtonLoading(locateBtn, true, "Locating...");
    try {
      await picker.locateUser();
      window.CivicUI.showToast("Location detected! Drag marker to refine if needed.", "success");
    } catch (err) {
      window.CivicUI.showToast(err.message, "warning");
    } finally {
      window.CivicUI.setButtonLoading(locateBtn, false);
    }
  });

  // Upload zone click & preview validation
  uploadZone?.addEventListener("click", () => imageInput?.click());

  imageInput?.addEventListener("change", () => {
    const file = imageInput.files?.[0];
    if (!file) return;

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      window.CivicUI.showAlert("report-alert", "Please upload a JPG, PNG, or WEBP image.");
      imageInput.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      window.CivicUI.showAlert("report-alert", "Image must be 5 MB or smaller.");
      imageInput.value = "";
      return;
    }

    window.CivicUI.clearAlert("report-alert");
    selectedImageFile = file;
    const reader = new FileReader();
    reader.onload = (e) => {
      previewImg.src = e.target.result;
      previewWrap.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  });

  document.getElementById("remove-image-btn")?.addEventListener("click", () => {
    selectedImageFile = null;
    imageInput.value = "";
    previewWrap.classList.add("hidden");
  });

  function renderAiSuggestion(suggestion) {
    lastAiSuggestion = suggestion;
    const esc = window.CivicUI.escapeHtml;
    const confidencePct = Math.round((suggestion.confidence || 0) * 100);

    aiResultBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
        <span class="badge badge-ai">AI Suggestion (${confidencePct}% confidence)</span>
        ${window.CivicUI.priorityBadge(suggestion.priority)}
      </div>
      <dl>
        <dt>Suggested Title</dt>
        <dd>${esc(suggestion.title || "—")}</dd>
        <dt>Category</dt>
        <dd>${esc(suggestion.category)}</dd>
        <dt>Draft Description</dt>
        <dd>${esc(suggestion.description)}</dd>
        <dt>Reasoning</dt>
        <dd class="text-muted">${esc(suggestion.reasoning || "—")}</dd>
      </dl>
    `;
    aiResultBox.classList.remove("hidden");
    applyAiBtn.classList.remove("hidden");

    const dups = suggestion.possible_duplicates || [];
    if (dups.length > 0) {
      duplicateBox.innerHTML = `
        <div class="alert alert-warning" style="display:block;">
          <strong>Possible Duplicate Complaint(s) Nearby</strong>
          <ul style="margin:0.4rem 0 0;padding-left:1.2rem;font-size:0.84rem;">
            ${dups
              .map(
                (d) =>
                  `<li><strong>${esc(d.complaint_id)}</strong>: ${esc(d.title)} (${d.distance_meters}m away, ${esc(d.status)})</li>`
              )
              .join("")}
          </ul>
        </div>`;
      duplicateBox.classList.remove("hidden");
    } else {
      duplicateBox.classList.add("hidden");
    }
  }

  // AI Image Analysis via Gemma 4 (backend only)
  analyzeBtn?.addEventListener("click", async () => {
    window.CivicUI.clearAlert("ai-alert");
    if (!selectedImageFile) {
      window.CivicUI.showAlert("ai-alert", "Please upload an issue photograph first.", "warning");
      return;
    }

    const fd = new FormData();
    fd.append("image", selectedImageFile);
    fd.append("latitude", document.getElementById("latitude").value);
    fd.append("longitude", document.getElementById("longitude").value);
    fd.append("hint", document.getElementById("title").value.trim());

    window.CivicUI.setButtonLoading(analyzeBtn, true, "Analyzing photo...");
    try {
      const res = await window.CivicAPI.post("/api/ai/analyze-image", fd);
      renderAiSuggestion(res.data.suggestion);
      window.CivicUI.showToast("AI analysis ready! Review before applying.", "success");
    } catch (err) {
      window.CivicUI.showAlert("ai-alert", err.message || "AI analysis unavailable.", "warning");
    } finally {
      window.CivicUI.setButtonLoading(analyzeBtn, false);
    }
  });

  // AI Text Classification via Gemma 4
  classifyBtn?.addEventListener("click", async () => {
    window.CivicUI.clearAlert("ai-alert");
    const title = document.getElementById("title").value.trim();
    const description = document.getElementById("description").value.trim();
    if (title.length < 3 && description.length < 10) {
      window.CivicUI.showAlert("ai-alert", "Enter a title or description first.", "warning");
      return;
    }

    window.CivicUI.setButtonLoading(classifyBtn, true, "Classifying...");
    try {
      const lat = document.getElementById("latitude").value;
      const lng = document.getElementById("longitude").value;
      const res = await window.CivicAPI.post("/api/ai/classify-complaint", {
        title,
        description,
        latitude: lat ? Number(lat) : null,
        longitude: lng ? Number(lng) : null,
      });
      renderAiSuggestion(res.data.suggestion);
    } catch (err) {
      window.CivicUI.showAlert("ai-alert", err.message || "AI classification unavailable.", "warning");
    } finally {
      window.CivicUI.setButtonLoading(classifyBtn, false);
    }
  });

  // User explicitly reviews and applies AI suggestion to form fields
  applyAiBtn?.addEventListener("click", () => {
    if (!lastAiSuggestion) return;
    if (lastAiSuggestion.title) document.getElementById("title").value = lastAiSuggestion.title;
    if (lastAiSuggestion.category) document.getElementById("category").value = lastAiSuggestion.category;
    if (lastAiSuggestion.description) document.getElementById("description").value = lastAiSuggestion.description;
    if (lastAiSuggestion.priority) document.getElementById("priority").value = lastAiSuggestion.priority;
    window.CivicUI.showToast("AI suggestions applied. You can edit any field before submitting.", "info");
  });

  // Submit complaint to Flask + MongoDB
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    window.CivicUI.clearAlert("report-alert");

    const title = document.getElementById("title").value.trim();
    const description = document.getElementById("description").value.trim();
    const category = document.getElementById("category").value;
    const priority = document.getElementById("priority").value;
    const latitude = document.getElementById("latitude").value.trim();
    const longitude = document.getElementById("longitude").value.trim();
    const location_address = document.getElementById("location-address").value.trim();

    if (!latitude || !longitude) {
      window.CivicUI.showAlert("report-alert", "Please pin the issue location on the map or click 'Detect My Location'.");
      return;
    }

    const fd = new FormData();
    fd.append("title", title);
    fd.append("description", description);
    fd.append("category", category);
    fd.append("priority", priority);
    fd.append("latitude", latitude);
    fd.append("longitude", longitude);
    fd.append("location_address", location_address);
    if (selectedImageFile) fd.append("image", selectedImageFile);
    if (lastAiSuggestion) fd.append("ai_analysis", JSON.stringify(lastAiSuggestion));

    window.CivicUI.setButtonLoading(submitBtn, true, "Submitting...");
    try {
      const res = await window.CivicAPI.post("/api/complaints", fd);
      const created = res.data.complaint;
      window.CivicUI.showToast(`Complaint ${created.complaint_id} submitted!`, "success");
      window.location.href = `complaint-details.html?id=${encodeURIComponent(created.complaint_id)}`;
    } catch (err) {
      window.CivicUI.showAlert("report-alert", err.message || "Could not submit complaint.");
    } finally {
      window.CivicUI.setButtonLoading(submitBtn, false);
    }
  });
}

async function initMyComplaintsPage() {
  const listEl = document.getElementById("my-complaints-list");
  const searchInput = document.getElementById("filter-search");
  const categorySelect = document.getElementById("filter-category");
  const statusSelect = document.getElementById("filter-status");
  const filterBtn = document.getElementById("apply-filters-btn");

  async function loadList() {
    listEl.innerHTML = `<div class="loading-state"><span class="spinner spinner-dark"></span> Loading complaints...</div>`;
    const params = new URLSearchParams();
    if (searchInput.value.trim()) params.set("search", searchInput.value.trim());
    if (categorySelect.value) params.set("category", categorySelect.value);
    if (statusSelect.value) params.set("status", statusSelect.value);

    try {
      const res = await window.CivicAPI.get(`/api/complaints?${params.toString()}`);
      const items = res.data?.complaints || [];
      document.getElementById("complaints-total-label").textContent = `${res.data?.total || 0} complaint(s)`;

      if (items.length === 0) {
        listEl.innerHTML = `
          <div class="card empty-state">
            <div class="empty-icon">🔍</div>
            <p><strong>No matching complaints found</strong></p>
            <a href="report-issue.html" class="btn btn-primary btn-sm mt-1">Report New Issue</a>
          </div>`;
        return;
      }

      const esc = window.CivicUI.escapeHtml;
      listEl.innerHTML = `
        <div class="complaint-list">
          ${items
            .map(
              (c) => `
            <div class="complaint-card">
              <div style="flex:1;min-width:0;">
                <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                  <span class="complaint-code">${esc(c.complaint_id)}</span>
                  ${window.CivicUI.statusBadge(c.status)}
                  ${window.CivicUI.priorityBadge(c.priority)}
                </div>
                <h3 style="font-size:1.05rem;margin:0.5rem 0 0.25rem;">${esc(c.title)}</h3>
                <p class="text-sm text-muted mb-0">${esc(c.description.slice(0, 140))}${c.description.length > 140 ? "..." : ""}</p>
                <div class="complaint-meta">
                  <span>${esc(c.category)}</span>
                  <span>•</span>
                  <span>${esc(window.CivicUI.formatDate(c.created_at))}</span>
                  ${c.assigned_department_name ? `<span>• Assigned: ${esc(c.assigned_department_name)}</span>` : ""}
                </div>
              </div>
              <a href="complaint-details.html?id=${encodeURIComponent(c.complaint_id)}" class="btn btn-outline btn-sm">View Details</a>
            </div>`
            )
            .join("")}
        </div>`;
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div>`;
    }
  }

  filterBtn?.addEventListener("click", loadList);
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadList();
  });
  categorySelect?.addEventListener("change", loadList);
  statusSelect?.addEventListener("change", loadList);

  await loadList();
}

async function initComplaintDetailsPage(user) {
  const params = new URLSearchParams(window.location.search);
  const identifier = params.get("id");
  const wrapper = document.getElementById("complaint-detail-content");

  if (!identifier) {
    wrapper.innerHTML = `<div class="alert alert-error">No complaint ID specified.</div>`;
    return;
  }

  try {
    const res = await window.CivicAPI.get(`/api/complaints/${encodeURIComponent(identifier)}`);
    const c = res.data.complaint;
    const timeline = res.data.timeline || [];
    const esc = window.CivicUI.escapeHtml;
    const canModify = user.role === "admin" || (c.user_id === user.id && c.status === "pending");

    wrapper.innerHTML = `
      <div class="detail-grid">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;">
            <div>
              <span class="complaint-code">${esc(c.complaint_id)}</span>
              <h2 style="margin-top:0.5rem;font-size:1.45rem;">${esc(c.title)}</h2>
            </div>
            <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
              ${window.CivicUI.statusBadge(c.status)}
              ${window.CivicUI.priorityBadge(c.priority)}
            </div>
          </div>

          <p class="mt-2" style="color:var(--text-secondary);white-space:pre-line;">${esc(c.description)}</p>

          ${
            c.image_url
              ? `<img class="detail-image" src="${esc(window.CivicAPI.resolveAssetUrl(c.image_url))}" alt="Complaint evidence photo">`
              : ""
          }

          <div class="mt-3">
            <h3 class="card-title mb-1">Issue Location</h3>
            <p class="text-sm text-muted">${esc(c.location_address || `${c.latitude}, ${c.longitude}`)}</p>
            <div id="detail-map" class="map-picker" style="height:260px;"></div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:1.25rem;">
          <div class="card">
            <h3 class="card-title mb-2">Complaint Summary</h3>
            <div class="text-sm" style="display:grid;gap:0.55rem;">
              <div><strong>Category:</strong> ${esc(c.category)}</div>
              <div><strong>Reported By:</strong> ${esc(c.reporter_name)}</div>
              <div><strong>Submitted:</strong> ${esc(window.CivicUI.formatDate(c.created_at))}</div>
              <div><strong>Department:</strong> ${esc(c.assigned_department_name || "Pending assignment")}</div>
              ${c.admin_notes ? `<div><strong>Official Note:</strong> ${esc(c.admin_notes)}</div>` : ""}
              ${c.resolved_at ? `<div><strong>Resolved On:</strong> ${esc(window.CivicUI.formatDate(c.resolved_at))}</div>` : ""}
            </div>

            ${
              canModify
                ? `<div style="display:flex;gap:0.65rem;margin-top:1.15rem;flex-wrap:wrap;">
                    <button id="delete-complaint-btn" class="btn btn-danger btn-sm" type="button">Delete Complaint</button>
                  </div>`
                : ""
            }
          </div>

          <div class="card">
            <h3 class="card-title mb-2">Status Timeline</h3>
            <ul class="timeline">
              ${timeline
                .map(
                  (u) => `
                <li class="timeline-item">
                  <span class="timeline-dot"></span>
                  <div class="text-sm"><strong>${esc(u.message)}</strong></div>
                  <div class="timeline-meta">
                    ${esc(u.updated_by_name)} (${esc(u.updated_by_role)}) • ${esc(window.CivicUI.formatDate(u.created_at))}
                  </div>
                </li>`
                )
                .join("")}
            </ul>
          </div>
        </div>
      </div>
    `;

    if (c.latitude != null && c.longitude != null) {
      window.CivicMap.renderSinglePin("detail-map", c.latitude, c.longitude, c.title);
    }

    document.getElementById("delete-complaint-btn")?.addEventListener("click", async () => {
      if (!confirm("Are you sure you want to permanently delete this complaint?")) return;
      try {
        await window.CivicAPI.delete(`/api/complaints/${encodeURIComponent(c.complaint_id)}`);
        window.CivicUI.showToast("Complaint deleted.", "success");
        window.location.href = user.role === "admin" ? "admin-dashboard.html" : "my-complaints.html";
      } catch (err) {
        window.CivicUI.showToast(err.message, "error");
      }
    });
  } catch (err) {
    wrapper.innerHTML = `<div class="alert alert-error">${window.CivicUI.escapeHtml(err.message)}</div>`;
  }
}
