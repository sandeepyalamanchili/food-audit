require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const db = require('./db');

const authRoutes = require('./routes/auth');
const accountRoutes = require('./routes/accounts');
const locationRoutes = require('./routes/locations');
const dishRoutes = require('./routes/dishes');
const auditRoutes = require('./routes/audits');
const dashboardRoutes = require('./routes/dashboard');

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'food-audit-backend' }));

app.use('/api/auth', authRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/dishes', dishRoutes);
app.use('/api/audits', auditRoutes);
app.use('/api/dashboard', dashboardRoutes);

// Multer and other thrown errors land here instead of crashing the process.
app.use((err, req, res, next) => {
  console.error(err);
  if (err.message && err.message.includes('image')) return res.status(400).json({ error: err.message });
  res.status(500).json({ error: 'Something went wrong' });
});

// Safe to call every boot — CREATE TABLE IF NOT EXISTS / seed-if-empty, so it's a no-op
// on every restart after the first. `npm run db:migrate` runs the same thing standalone,
// which is what Render's start command does before this file ever runs.
db.migrate()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Food Audit backend listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to migrate/start:', err);
    process.exit(1);
  });

module.exports = app;
