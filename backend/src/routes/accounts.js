const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { uid } = require('../lib/vision');
const { verifyAdminPin, setAdminPin } = require('../lib/settings');

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/', async (req, res, next) => {
  try {
    const accounts = await db.all('SELECT id, name, email, role, created_at FROM accounts ORDER BY created_at ASC');
    res.json({ accounts });
  } catch (err) { next(err); }
});

// Pending "forgot password" requests, newest first — this is how the admin finds out
// someone needs a password reset, since a locked-out person can't log in to ask directly.
router.get('/password-reset-requests', async (req, res, next) => {
  try {
    const requests = await db.all(
      'SELECT * FROM password_reset_requests WHERE resolved_at IS NULL ORDER BY requested_at DESC'
    );
    res.json({ requests });
  } catch (err) { next(err); }
});

// Dismiss a request without changing the password (e.g. it was handled another way).
router.delete('/password-reset-requests/:requestId', async (req, res, next) => {
  try {
    const request = await db.get('SELECT * FROM password_reset_requests WHERE id = ?', [req.params.requestId]);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    await db.run('UPDATE password_reset_requests SET resolved_at = ? WHERE id = ?', [Date.now(), request.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// The actual reset: only the admin can set a new password for any account. This also
// clears any pending reset request(s) for that account, since it's now resolved.
router.put('/:id/password', async (req, res, next) => {
  try {
    const account = await db.get('SELECT * FROM accounts WHERE id = ?', [req.params.id]);
    if (!account) return res.status(404).json({ error: 'Account not found' });
    const { newPassword } = req.body || {};
    if (!newPassword || newPassword.length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });

    const passwordHash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE accounts SET password_hash = ? WHERE id = ?', [passwordHash, account.id]);
    await db.run(
      'UPDATE password_reset_requests SET resolved_at = ? WHERE account_id = ? AND resolved_at IS NULL',
      [Date.now(), account.id]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const { name, email, password, role, pin } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name is required' });
    if (!email || !email.trim()) return res.status(400).json({ error: 'Email is required' });
    if (!password || password.length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });

    const existing = await db.get('SELECT id FROM accounts WHERE lower(email) = lower(?)', [email]);
    if (existing) return res.status(409).json({ error: 'An account with that email already exists' });

    // Creating an admin account requires the current admin-creation PIN. Anything else
    // (or no role specified) creates a restricted "auditor" account, no PIN needed.
    let finalRole = 'auditor';
    if (role === 'admin') {
      if (!(await verifyAdminPin(pin))) return res.status(403).json({ error: 'Incorrect admin PIN' });
      finalRole = 'admin';
    }

    const id = uid('acct');
    const passwordHash = bcrypt.hashSync(password, 10);
    await db.run(
      'INSERT INTO accounts (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, name.trim(), email.trim(), passwordHash, finalRole, Date.now()]
    );

    res.status(201).json({ account: { id, name: name.trim(), email: email.trim(), role: finalRole, created_at: Date.now() } });
  } catch (err) { next(err); }
});

// Change the admin-creation PIN — requires knowing the current one.
router.put('/admin-pin', async (req, res, next) => {
  try {
    const { currentPin, newPin } = req.body || {};
    if (!(await verifyAdminPin(currentPin))) return res.status(403).json({ error: 'Current PIN is incorrect' });
    if (!newPin || String(newPin).trim().length < 4) return res.status(400).json({ error: 'New PIN must be at least 4 characters' });
    await setAdminPin(String(newPin).trim());
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const account = await db.get('SELECT * FROM accounts WHERE id = ?', [req.params.id]);
    if (!account) return res.status(404).json({ error: 'Account not found' });
    if (account.role === 'admin') return res.status(403).json({ error: "Can't delete the admin account" });
    await db.run('DELETE FROM accounts WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
