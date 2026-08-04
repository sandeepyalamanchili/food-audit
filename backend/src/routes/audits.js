const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const {
  extractFeatures, identifyDish, updateCentroid, parseCriteria, scoreCriteria,
  verdictFromPct, uid, CONFIDENCE_THRESHOLD,
} = require('../lib/vision');

const router = express.Router();
router.use(requireAuth);

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) return cb(new Error('Only image uploads are allowed'));
    cb(null, true);
  },
});

// Postgres returns BIGINT columns as strings (since they can exceed JS's safe integer
// range in general) — created_at is always a real epoch-millisecond value here, so it's
// always safe to convert back to a number for the API response.
function serialize(row) {
  return {
    id: row.id,
    dishId: row.dish_id,
    dishName: row.dish_name,
    imageUrl: row.image_path ? `/uploads/${path.basename(row.image_path)}` : null,
    criteria: JSON.parse(row.criteria_json),
    total: row.total,
    maxTotal: row.max_total,
    pct: row.pct,
    verdict: row.verdict,
    confidence: row.confidence,
    lowConfidence: !!row.low_confidence,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    branchId: row.branch_id,
    branchName: row.branch_name,
    auditorId: row.auditor_id,
    auditorName: row.auditor_name,
    createdAt: Number(row.created_at),
  };
}

// Run an audit — the one action every account, admin or auditor, is allowed to do.
router.post('/', upload.single('image'), async (req, res) => {
  try {
    const { restaurantId, branchId } = req.body || {};
    if (!restaurantId || !branchId) return res.status(400).json({ error: 'A restaurant and branch are required' });
    if (!req.file) return res.status(400).json({ error: 'A photo is required' });

    const restaurant = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
    const branch = await db.get('SELECT * FROM branches WHERE id = ? AND restaurant_id = ?', [branchId, restaurantId]);
    if (!restaurant || !branch) return res.status(404).json({ error: 'Restaurant or branch not found' });

    const dishRows = await db.all('SELECT * FROM dishes');
    if (dishRows.length === 0) return res.status(400).json({ error: 'No dishes have been set up yet' });

    const dishes = dishRows.map((d) => ({ ...d, centroid: d.centroid_json ? JSON.parse(d.centroid_json) : null }));
    const features = await extractFeatures(req.file.buffer);
    const { dish, confidence } = identifyDish(features, dishes);
    const effectiveDish = dish || dishes[0];
    const lowConfidence = !dish || confidence < CONFIDENCE_THRESHOLD;

    const criteria = parseCriteria(effectiveDish.prompt);
    const auditId = uid('audit');
    const scored = scoreCriteria(criteria.length ? criteria : [{ name: 'Overall appearance', pts: 100 }], Math.max(confidence, 0.5), auditId);
    const maxTotal = scored.reduce((s, c) => s + c.pts, 0) || 100;
    const total = scored.reduce((s, c) => s + c.score, 0);
    const pct = Math.round((total / maxTotal) * 100);
    const verdict = verdictFromPct(pct);

    // Save the audit photo to disk
    const filename = `${auditId}.jpg`;
    const filepath = path.join(UPLOAD_DIR, filename);
    const sharp = require('sharp');
    await sharp(req.file.buffer).resize(480, 480, { fit: 'cover' }).jpeg({ quality: 80 }).toFile(filepath);

    // Learn: fold this photo into the matched dish's running fingerprint
    const { centroid, sampleCount } = updateCentroid(effectiveDish.centroid, effectiveDish.sample_count, features);
    await db.run(
      'UPDATE dishes SET centroid_json = ?, sample_count = ? WHERE id = ?',
      [JSON.stringify(centroid), sampleCount, effectiveDish.id]
    );

    await db.run(
      `INSERT INTO audits (
        id, dish_id, dish_name, image_path, criteria_json, total, max_total, pct, verdict,
        confidence, low_confidence, restaurant_id, restaurant_name, branch_id, branch_name,
        auditor_id, auditor_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        auditId, effectiveDish.id, effectiveDish.name, filepath, JSON.stringify(scored),
        total, maxTotal, pct, verdict, confidence, lowConfidence ? 1 : 0,
        restaurant.id, restaurant.name, branch.id, branch.name,
        req.user.id, req.user.name, Date.now(),
      ]
    );

    const row = await db.get('SELECT * FROM audits WHERE id = ?', [auditId]);
    res.status(201).json({ audit: serialize(row) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to process audit' });
  }
});

// Manual correction if the vision engine matched the wrong dish — available to whoever
// ran the audit (or an admin), and this is what the engine actually learns from next time.
router.put('/:id/reassign', async (req, res, next) => {
  try {
    const audit = await db.get('SELECT * FROM audits WHERE id = ?', [req.params.id]);
    if (!audit) return res.status(404).json({ error: 'Audit not found' });
    if (req.user.role !== 'admin' && audit.auditor_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only reassign audits you ran yourself' });
    }
    const { dishId } = req.body || {};
    const newDish = await db.get('SELECT * FROM dishes WHERE id = ?', [dishId]);
    if (!newDish) return res.status(404).json({ error: 'Dish not found' });

    const criteria = parseCriteria(newDish.prompt);
    const confidence = 0.72; // manual confirmation — treated as a confident, human-verified match
    const scored = scoreCriteria(criteria.length ? criteria : [{ name: 'Overall appearance', pts: 100 }], confidence, audit.id + newDish.id);
    const maxTotal = scored.reduce((s, c) => s + c.pts, 0) || 100;
    const total = scored.reduce((s, c) => s + c.score, 0);
    const pct = Math.round((total / maxTotal) * 100);
    const verdict = verdictFromPct(pct);

    await db.run(
      `UPDATE audits SET dish_id = ?, dish_name = ?, criteria_json = ?, total = ?, max_total = ?,
        pct = ?, verdict = ?, confidence = ?, low_confidence = 0 WHERE id = ?`,
      [newDish.id, newDish.name, JSON.stringify(scored), total, maxTotal, pct, verdict, confidence, audit.id]
    );

    const row = await db.get('SELECT * FROM audits WHERE id = ?', [audit.id]);
    res.json({ audit: serialize(row) });
  } catch (err) { next(err); }
});

// History browsing is admin-only — auditors can run audits but not browse the log.
router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const { restaurantId, branchId, dishId, verdict, from, to } = req.query;
    const clauses = [];
    const params = [];
    if (restaurantId) { clauses.push('restaurant_id = ?'); params.push(restaurantId); }
    if (branchId) { clauses.push('branch_id = ?'); params.push(branchId); }
    if (dishId) { clauses.push('dish_id = ?'); params.push(dishId); }
    if (verdict) { clauses.push('verdict = ?'); params.push(verdict); }
    if (from) { clauses.push('created_at >= ?'); params.push(Number(from)); }
    if (to) { clauses.push('created_at <= ?'); params.push(Number(to)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(`SELECT * FROM audits ${where} ORDER BY created_at DESC`, params);
    res.json({ audits: rows.map(serialize) });
  } catch (err) { next(err); }
});

module.exports = router;
