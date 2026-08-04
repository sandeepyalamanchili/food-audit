const bcrypt = require('bcryptjs');
const db = require('../db');

const KEY = 'admin_creation_pin_hash';

async function verifyAdminPin(pin) {
  const row = await db.get('SELECT value FROM settings WHERE key = ?', [KEY]);
  if (!row) return false;
  return bcrypt.compareSync(String(pin || ''), row.value);
}

async function setAdminPin(newPin) {
  const hash = bcrypt.hashSync(String(newPin), 10);
  const existing = await db.get('SELECT key FROM settings WHERE key = ?', [KEY]);
  if (existing) {
    await db.run('UPDATE settings SET value = ? WHERE key = ?', [hash, KEY]);
  } else {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [KEY, hash]);
  }
}

module.exports = { verifyAdminPin, setAdminPin };
