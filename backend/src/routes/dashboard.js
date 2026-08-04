const express = require('express');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireAdmin);

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

router.get('/stats', async (req, res, next) => {
  try {
    const audits = await db.all('SELECT * FROM audits ORDER BY created_at ASC');
    const total = audits.length;
    const passCount = audits.filter((a) => a.verdict === 'Pass').length;
    const passRate = total ? Math.round((passCount / total) * 100) : 0;
    const avgScore = total ? Number((audits.reduce((s, a) => s + a.pct, 0) / total).toFixed(1)) : 0;
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    const failsThisWeek = audits.filter((a) => a.verdict === 'Fail' && Number(a.created_at) >= weekAgo).length;

    const byDish = {};
    audits.forEach((a) => {
      if (!byDish[a.dish_name]) byDish[a.dish_name] = { scores: [], pass: 0, count: 0 };
      byDish[a.dish_name].scores.push(a.pct);
      byDish[a.dish_name].count++;
      if (a.verdict === 'Pass') byDish[a.dish_name].pass++;
    });
    const perDish = Object.entries(byDish).map(([name, d]) => ({
      name, avgScore: Number(avg(d.scores).toFixed(1)), passRate: Math.round((d.pass / d.count) * 100), count: d.count,
    })).sort((a, b) => b.avgScore - a.avgScore);

    res.json({ total, passRate, avgScore, failsThisWeek, perDish });
  } catch (err) { next(err); }
});

router.get('/export.csv', async (req, res, next) => {
  try {
    const audits = await db.all('SELECT * FROM audits ORDER BY created_at DESC');
    const header = ['Date', 'Restaurant', 'Branch', 'Dish', 'Score', 'Max', 'Percent', 'Verdict', 'Auditor'];
    const rows = audits.map((a) => [
      new Date(Number(a.created_at)).toISOString(), a.restaurant_name, a.branch_name, a.dish_name,
      a.total, a.max_total, a.pct + '%', a.verdict, a.auditor_name,
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="food-audit-export.csv"');
    res.send(csv);
  } catch (err) { next(err); }
});

module.exports = router;
