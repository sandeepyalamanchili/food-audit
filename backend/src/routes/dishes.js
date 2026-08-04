const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { extractFeatures, parseCriteria, uid } = require('../lib/vision');

const router = express.Router();
router.use(requireAuth);

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) return cb(new Error('Only image uploads are allowed'));
    cb(null, true);
  },
});

function serialize(row) {
  return {
    id: row.id,
    name: row.name,
    prompt: row.prompt,
    refImageUrl: row.ref_image_path ? `/uploads/${path.basename(row.ref_image_path)}` : null,
    sampleCount: row.sample_count,
    createdAt: Number(row.created_at),
  };
}

router.get('/', async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM dishes ORDER BY created_at ASC');
    res.json({ dishes: rows.map(serialize) });
  } catch (err) { next(err); }
});

router.post('/', requireAdmin, upload.single('image'), async (req, res) => {
  try {
    const { name, prompt } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'Dish name is required' });
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'Marking prompt is required' });
    if (!req.file) return res.status(400).json({ error: 'A reference photo is required' });

    // Every audit must mark every aspect of the scheme the dish defines — enforce that
    // the prompt actually contains scoreable criteria before the dish can be saved.
    const criteria = parseCriteria(prompt);
    if (criteria.length === 0) {
      return res.status(400).json({ error: 'List each criterion with its point value, e.g. "Plating (20 pts)" — the audit scores every one listed here' });
    }

    const id = uid('dish');
    const filename = `${id}.jpg`;
    const filepath = path.join(UPLOAD_DIR, filename);
    const sharp = require('sharp');
    await sharp(req.file.buffer).resize(480, 480, { fit: 'cover' }).jpeg({ quality: 82 }).toFile(filepath);

    const features = await extractFeatures(req.file.buffer);

    await db.run(
      `INSERT INTO dishes (id, name, prompt, ref_image_path, centroid_json, sample_count, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name.trim(), prompt.trim(), filepath, JSON.stringify(features), 1, Date.now(), req.user.id]
    );

    const row = await db.get('SELECT * FROM dishes WHERE id = ?', [id]);
    res.status(201).json({ dish: serialize(row) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save dish' });
  }
});

router.put('/:id', requireAdmin, upload.single('image'), async (req, res) => {
  try {
    const existing = await db.get('SELECT * FROM dishes WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Dish not found' });

    const { name, prompt } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'Dish name is required' });
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'Marking prompt is required' });
    const criteria = parseCriteria(prompt);
    if (criteria.length === 0) {
      return res.status(400).json({ error: 'List each criterion with its point value, e.g. "Plating (20 pts)" — the audit scores every one listed here' });
    }

    let centroidJson = existing.centroid_json;
    let sampleCount = existing.sample_count;
    let refImagePath = existing.ref_image_path;

    if (req.file) {
      const sharp = require('sharp');
      const filename = `${existing.id}.jpg`;
      refImagePath = path.join(UPLOAD_DIR, filename);
      await sharp(req.file.buffer).resize(480, 480, { fit: 'cover' }).jpeg({ quality: 82 }).toFile(refImagePath);
      const features = await extractFeatures(req.file.buffer);
      centroidJson = JSON.stringify(features);
      sampleCount = 1; // a new reference photo restarts the learned profile
    }

    await db.run(
      `UPDATE dishes SET name = ?, prompt = ?, ref_image_path = ?, centroid_json = ?, sample_count = ? WHERE id = ?`,
      [name.trim(), prompt.trim(), refImagePath, centroidJson, sampleCount, existing.id]
    );

    const row = await db.get('SELECT * FROM dishes WHERE id = ?', [existing.id]);
    res.json({ dish: serialize(row) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update dish' });
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM dishes WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Dish not found' });
    await db.run('DELETE FROM dishes WHERE id = ?', [req.params.id]); // past audits keep their own dish_name snapshot
    if (existing.ref_image_path && fs.existsSync(existing.ref_image_path)) fs.unlinkSync(existing.ref_image_path);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
