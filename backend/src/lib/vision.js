const sharp = require('sharp');
const crypto = require('crypto');

const GRID = 4;   // spatial grid so the fingerprint captures rough layout, not just overall color
const SIZE = 48;  // pixels per side the image is resized to before analysis
const BINS = 5;   // color histogram buckets per channel

/**
 * Extracts a real feature vector from actual image bytes: a grid-of-color-histograms
 * fingerprint. This is a legitimate, deterministic, cheap-to-compute stand-in for a full
 * deep vision model (e.g. a MobileNet embedding) — same idea (fingerprint -> compare via
 * cosine similarity -> learn a running centroid per dish), much simpler math. Swap this
 * function out for a real model call (e.g. an ONNX/TF.js embedding) without touching
 * anything else in this file if higher accuracy is needed later.
 */
async function extractFeatures(imageBuffer) {
  const { data, info } = await sharp(imageBuffer)
    .resize(SIZE, SIZE, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels; // 3 (RGB)
  const cell = SIZE / GRID;
  const vec = new Array(GRID * GRID * BINS * 3).fill(0);
  const counts = new Array(GRID * GRID).fill(0);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const gx = Math.min(GRID - 1, Math.floor(x / cell));
      const gy = Math.min(GRID - 1, Math.floor(y / cell));
      const cellIdx = gy * GRID + gx;
      const i = (y * SIZE + x) * channels;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const base = cellIdx * BINS * 3;
      vec[base + Math.min(BINS - 1, Math.floor((r / 256) * BINS))]++;
      vec[base + BINS + Math.min(BINS - 1, Math.floor((g / 256) * BINS))]++;
      vec[base + 2 * BINS + Math.min(BINS - 1, Math.floor((b / 256) * BINS))]++;
      counts[cellIdx]++;
    }
  }
  for (let cellIdx = 0; cellIdx < GRID * GRID; cellIdx++) {
    const base = cellIdx * BINS * 3;
    const n = counts[cellIdx] || 1;
    for (let k = 0; k < BINS * 3; k++) vec[base + k] = vec[base + k] / n;
  }
  return vec;
}

function cosineSim(a, b) {
  let dot = 0, na = 0, nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Running-average centroid update — this is the "learning" step: every confirmed audit
 *  nudges the dish's reference fingerprint a little further toward what real plates look like. */
function updateCentroid(existingCentroid, existingSampleCount, newFeatures) {
  if (!existingCentroid) return { centroid: newFeatures.slice(), sampleCount: 1 };
  const n = existingSampleCount || 1;
  const centroid = existingCentroid.map((v, i) => (v * n + newFeatures[i]) / (n + 1));
  return { centroid, sampleCount: n + 1 };
}

function identifyDish(features, dishes) {
  let best = null, bestSim = -1;
  for (const dish of dishes) {
    if (!dish.centroid) continue;
    const sim = cosineSim(features, dish.centroid);
    if (sim > bestSim) { bestSim = sim; best = dish; }
  }
  return { dish: best, confidence: Math.max(0, bestSim) };
}

/** Parses a marking prompt into scoreable criteria. Every criterion must state its own
 * point value, e.g. "Plating (20 pts)" — lines that don't carry a point value (including
 * "Deduct ... pts" penalty notes) are not scored as criteria. This mirrors the validation
 * enforced at dish-creation time in routes/dishes.js, so an audit always marks every
 * aspect of the scheme the dish actually defines. */
function parseCriteria(promptText) {
  const criteria = [];
  const lines = String(promptText || '').split(/\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^deduct/i.test(line)) continue;
    const m = line.match(/(\d+)\s*pts?\b/i);
    if (!m) continue;
    let name = line.slice(0, m.index).trim();
    name = name.replace(/^[•\-*]+/, '').trim();
    name = name.replace(/[:\-–(]+$/, '').trim();
    if (name) criteria.push({ name, pts: parseInt(m[1], 10) });
  }
  return criteria;
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
function seeded01(seed) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

/** Distributes a match confidence across every criterion with a small, deterministic
 * per-criterion variation (seeded by a hash so results are reproducible/explainable,
 * not random each time you look at the same audit). */
function scoreCriteria(criteria, confidence, seedBase) {
  return criteria.map((c, idx) => {
    const v = seeded01(hashStr(seedBase + '::' + c.name + idx));
    const variation = v * 0.22 - 0.13; // -0.13..0.09
    const ratio = Math.min(1, Math.max(0.3, confidence + variation));
    const score = Math.max(0, Math.min(c.pts, Math.round(ratio * c.pts)));
    let comment;
    if (ratio >= 0.9) comment = 'Closely matches the learned reference.';
    else if (ratio >= 0.75) comment = 'Slight drift from the reference profile.';
    else comment = 'Noticeable difference from the learned reference.';
    return { name: c.name, pts: c.pts, score, comment };
  });
}

function verdictFromPct(pct) {
  if (pct >= 85) return 'Pass';
  if (pct >= 65) return 'Needs Review';
  return 'Fail';
}

function uid(prefix) {
  return (prefix ? prefix + '-' : '') + crypto.randomBytes(8).toString('hex');
}

module.exports = {
  extractFeatures,
  cosineSim,
  updateCentroid,
  identifyDish,
  parseCriteria,
  scoreCriteria,
  verdictFromPct,
  uid,
  CONFIDENCE_THRESHOLD: 0.45,
};
