const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');
const { uid } = require('../lib/vision');

const router = express.Router();

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

    const account = await db.get('SELECT * FROM accounts WHERE lower(email) = lower(?)', [email]);
    if (!account || !bcrypt.compareSync(password, account.password_hash)) {
      return res.status(401).json({ error: 'Incorrect email or password' });
    }

    const token = signToken(account);
    res.json({
      token,
      user: { id: account.id, name: account.name, email: account.email, role: account.role },
    });
  } catch (err) { next(err); }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// Public — a person who's locked out can't log in to ask for help, so this doesn't
// require auth. It only ever notifies the admin; it never resets anything itself.
router.post('/request-password-reset', async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email || !email.trim()) return res.status(400).json({ error: 'Email is required' });

    const account = await db.get('SELECT * FROM accounts WHERE lower(email) = lower(?)', [email.trim()]);
    // Always respond the same way whether or not the account exists, so this endpoint
    // can't be used to check which emails have accounts.
    if (account) {
      const existing = await db.get(
        'SELECT * FROM password_reset_requests WHERE account_id = ? AND resolved_at IS NULL',
        [account.id]
      );
      if (existing) {
        await db.run('UPDATE password_reset_requests SET requested_at = ? WHERE id = ?', [Date.now(), existing.id]);
      } else {
        await db.run(
          'INSERT INTO password_reset_requests (id, account_id, email, name, requested_at) VALUES (?, ?, ?, ?, ?)',
          [uid('reset'), account.id, account.email, account.name, Date.now()]
        );
      }
    }
    res.json({ message: "If that account exists, the admin has been notified and can reset the password." });
  } catch (err) { next(err); }
});

module.exports = router;
