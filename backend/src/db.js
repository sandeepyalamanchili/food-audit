const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env and set your Neon/Postgres connection string.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
});

/**
 * Thin helper so call sites can keep writing SQLite-style '?' placeholders
 * (converted to Postgres's $1, $2... here) and get back plain rows instead
 * of a full pg Result object.
 */
function toPgPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}
const db = {
  async get(sql, params = []) {
    const res = await pool.query(toPgPlaceholders(sql), params);
    return res.rows[0];
  },
  async all(sql, params = []) {
    const res = await pool.query(toPgPlaceholders(sql), params);
    return res.rows;
  },
  async run(sql, params = []) {
    const res = await pool.query(toPgPlaceholders(sql), params);
    return { rowCount: res.rowCount, rows: res.rows };
  },
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'auditor')),
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  ref_image_path TEXT,
  centroid_json TEXT,
  sample_count INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  created_by TEXT REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS audits (
  id TEXT PRIMARY KEY,
  dish_id TEXT REFERENCES dishes(id),
  dish_name TEXT NOT NULL,
  image_path TEXT,
  criteria_json TEXT NOT NULL,
  total REAL NOT NULL,
  max_total REAL NOT NULL,
  pct REAL NOT NULL,
  verdict TEXT NOT NULL,
  confidence REAL NOT NULL,
  low_confidence INTEGER NOT NULL DEFAULT 0,
  restaurant_id TEXT REFERENCES restaurants(id),
  restaurant_name TEXT,
  branch_id TEXT REFERENCES branches(id),
  branch_name TEXT,
  auditor_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  auditor_name TEXT,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audits_created_at ON audits(created_at);
CREATE INDEX IF NOT EXISTS idx_audits_dish ON audits(dish_id);
CREATE INDEX IF NOT EXISTS idx_audits_branch ON audits(branch_id);
CREATE INDEX IF NOT EXISTS idx_audits_auditor ON audits(auditor_id);

CREATE TABLE IF NOT EXISTS password_reset_requests (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  requested_at BIGINT NOT NULL,
  resolved_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_reset_requests_account ON password_reset_requests(account_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Creates tables and seeds the default admin account + PIN if they don't exist yet.
 *  Safe to run every time the app starts, or standalone via `npm run db:migrate`. */
async function migrate() {
  await pool.query(SCHEMA);

  const { rows: accountRows } = await pool.query('SELECT COUNT(*)::int AS n FROM accounts');
  if (accountRows[0].n === 0) {
    const id = 'admin-' + Date.now();
    const passwordHash = bcrypt.hashSync('admin1234', 10);
    await pool.query(
      'INSERT INTO accounts (id, name, email, password_hash, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, 'Admin', 'admin@foodaudit.com', passwordHash, 'admin', Date.now()]
    );
    console.log('Seeded default admin account: admin@foodaudit.com / admin1234 — change this password after first login.');
  }

  const pinRow = await pool.query("SELECT value FROM settings WHERE key = 'admin_creation_pin_hash'");
  if (pinRow.rows.length === 0) {
    const pinHash = bcrypt.hashSync('0000', 10);
    await pool.query("INSERT INTO settings (key, value) VALUES ('admin_creation_pin_hash', $1)", [pinHash]);
    console.log('Seeded default admin-creation PIN: 0000 — change this from the Accounts screen once you can log in.');
  }
}

module.exports = db;
module.exports.pool = pool;
module.exports.migrate = migrate;
