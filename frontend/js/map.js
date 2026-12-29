/**
 * frontend/js/map.js
 * ------------------
 * Interactive Leaflet.js + OpenStreetMap wrapper used on:
 * - Public Landing Page live map
 * - Report Issue location picker (with GPS permission & reverse geocoding)
 * - Complaint Details single-pin map
 * - Admin Dashboard city-wide complaints map
 */

(function () {
  const DEFAULT_CENTER = [28.6139, 77.209]; // New Delhi fallback center
  const DEFAULT_ZOOM = 12;

  const STATUS_COLORS = {
    pending: "#d97706",
    under_review: "#6366f1",
    in_progress: "#2563eb",
    resolved: "#059669",
    rejected: "#dc2626",
  };

  function addOsmTiles(map) {
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
  }

  function colorMarkerIcon(color) {
    return L.divIcon({
      className: "civic-custom-marker",
      html: `<div style="width:18px;height:18px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      popupAnchor: [0, -10],
    });
  }

  async function reverseGeocode(lat, lng) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat
      )}&lon=${encodeURIComponent(lng)}`;
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return "";
      const data = await res.json();
      return data.display_name || "";
    } catch (_err) {
      return "";
    }
  }

  function initLocationPicker(elementId, options = {}) {
    const container = document.getElementById(elementId);
    if (!container || typeof L === "undefined") return null;

    const initialLat = options.lat ?? DEFAULT_CENTER[0];
    const initialLng = options.lng ?? DEFAULT_CENTER[1];
    const map = L.map(container).setView([initialLat, initialLng], DEFAULT_ZOOM);
    addOsmTiles(map);

    let marker = null;

    function setMarker(lat, lng, zoomTo = false) {
      const roundedLat = Number(lat).toFixed(6);
      const roundedLng = Number(lng).toFixed(6);
      if (marker) {
        marker.setLatLng([lat, lng]);
      } else {
        marker = L.marker([lat, lng], { draggable: true }).addTo(map);
        marker.on("dragend", async (e) => {
          const pos = e.target.getLatLng();
          if (typeof options.onPick === "function") {
            const addr = await reverseGeocode(pos.lat, pos.lng);
            options.onPick(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)), addr);
          }
        });
      }
      if (zoomTo) {
        map.setView([lat, lng], 16);
      }
      return { lat: Number(roundedLat), lng: Number(roundedLng) };
    }

    map.on("click", async (e) => {
      const coords = setMarker(e.latlng.lat, e.latlng.lng, false);
      if (typeof options.onPick === "function") {
        const addr = await reverseGeocode(coords.lat, coords.lng);
        options.onPick(coords.lat, coords.lng, addr);
      }
    });

    function locateUser() {
      return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error("Geolocation is not supported by your browser."));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          async (position) => {
            const { latitude, longitude } = position.coords;
            const coords = setMarker(latitude, longitude, true);
            const addr = await reverseGeocode(coords.lat, coords.lng);
            if (typeof options.onPick === "function") {
              options.onPick(coords.lat, coords.lng, addr);
            }
            resolve({ ...coords, address: addr });
          },
          (err) => {
            reject(
              new Error(
                err.code === 1
                  ? "Location permission denied. Please click directly on the map to pin the issue."
                  : "Could not detect your location. Click on the map to choose a location."
              )
            );
          },
          { enableHighAccuracy: true, timeout: 10000 }
        );
      });
    }

    return { map, setMarker, locateUser };
  }

  function renderSinglePin(elementId, lat, lng, title) {
    const container = document.getElementById(elementId);
    if (!container || typeof L === "undefined") return null;
    const map = L.map(container).setView([lat, lng], 15);
    addOsmTiles(map);
    L.marker([lat, lng])
      .addTo(map)
      .bindPopup(window.CivicUI.escapeHtml(title || "Reported Issue"))
      .openPopup();
    return map;
  }

  const activeMaps = new Map();

  function renderIssuesMap(elementId, points = []) {
    const container = document.getElementById(elementId);
    if (!container || typeof L === "undefined") return null;

    if (activeMaps.has(elementId)) {
      activeMaps.get(elementId).remove();
      activeMaps.delete(elementId);
    }

    const map = L.map(container).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    addOsmTiles(map);

    const bounds = [];
    points.forEach((p) => {
      if (p.latitude == null || p.longitude == null) return;
      const color = STATUS_COLORS[p.status] || "#0d9488";
      const latlng = [Number(p.latitude), Number(p.longitude)];
      bounds.push(latlng);
      const esc = window.CivicUI.escapeHtml;
      const popupHtml = `
        <div style="min-width:190px;font-family:inherit;">
          <strong style="color:#0b1727;">${esc(p.title)}</strong><br>
          <span style="font-size:12px;color:#0d9488;font-weight:700;">${esc(p.complaint_id)}</span><br>
          <span style="font-size:12px;color:#475569;">${esc(p.category)}</span><br>
          <span style="font-size:11px;text-transform:capitalize;color:${color};font-weight:700;">
            Status: ${esc(String(p.status || "").replaceAll("_", " "))}
          </span>
          ${p.location_address ? `<div style="font-size:11px;color:#64748b;margin-top:4px;">${esc(p.location_address)}</div>` : ""}
        </div>
      `;
      L.marker(latlng, { icon: colorMarkerIcon(color) }).addTo(map).bindPopup(popupHtml);
    });

    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }

    activeMaps.set(elementId, map);
    setTimeout(() => map.invalidateSize(), 150);
    return map;
  }

  window.CivicMap = {
    initLocationPicker,
    renderSinglePin,
    renderIssuesMap,
    reverseGeocode,
    STATUS_COLORS,
  };
})();
