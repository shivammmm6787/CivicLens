/**
 * backend/src/utils/geo.js
 * ------------------------
 * Geographic distance (Haversine) and keyword similarity for duplicate checks.
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'near', 'has', 'have',
  'been', 'are', 'was', 'were', 'not', 'but', 'our', 'your', 'very', 'into',
  'there', 'here', 'issue', 'problem', 'report', 'complaint', 'please',
]);

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function tokenize(text) {
  const words = String(text || '')
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g);
  if (!words) return new Set();
  return new Set(words.filter((w) => !STOP_WORDS.has(w)));
}

export function keywordSimilarity(textA, textB) {
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const w of a) {
    if (b.has(w)) overlap += 1;
  }
  const union = new Set([...a, ...b]).size;
  return union > 0 ? overlap / union : 0;
}
