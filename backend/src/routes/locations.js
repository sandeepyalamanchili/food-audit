const express = require('express');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { uid } = require('../lib/vision');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const restaurants = await db.all('SELECT * FROM restaurants ORDER BY created_at ASC');
    const branches = await db.all('SELECT * FROM branches ORDER BY created_at ASC');
    const withBranches = restaurants.map((r) => ({
      id: r.id,
      name: r.name,
      branches: branches.filter((b) => b.restaurant_id === r.id).map((b) => ({ id: b.id, name: b.name })),
    }));
    res.json({ restaurants: withBranches });
  } catch (err) { next(err); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { name } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'Restaurant name is required' });
    const id = uid('rest');
    await db.run('INSERT INTO restaurants (id, name, created_at) VALUES (?, ?, ?)', [id, name.trim(), Date.now()]);
    res.status(201).json({ restaurant: { id, name: name.trim(), branches: [] } });
  } catch (err) { next(err); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const restaurant = await db.get('SELECT * FROM restaurants WHERE id = ?', [req.params.id]);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    await db.run('DELETE FROM restaurants WHERE id = ?', [req.params.id]); // branches cascade
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post('/:id/branches', requireAdmin, async (req, res, next) => {
  try {
    const restaurant = await db.get('SELECT * FROM restaurants WHERE id = ?', [req.params.id]);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const { name } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'Branch name is required' });
    const id = uid('branch');
    await db.run(
      'INSERT INTO branches (id, restaurant_id, name, created_at) VALUES (?, ?, ?, ?)',
      [id, restaurant.id, name.trim(), Date.now()]
    );
    res.status(201).json({ branch: { id, name: name.trim() } });
  } catch (err) { next(err); }
});

router.delete('/:restaurantId/branches/:branchId', requireAdmin, async (req, res, next) => {
  try {
    const branch = await db.get(
      'SELECT * FROM branches WHERE id = ? AND restaurant_id = ?',
      [req.params.branchId, req.params.restaurantId]
    );
    if (!branch) return res.status(404).json({ error: 'Branch not found' });
    await db.run('DELETE FROM branches WHERE id = ?', [req.params.branchId]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
