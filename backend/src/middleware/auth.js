const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Copy .env.example to .env and set a real secret before starting the server.');
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload; // { id, name, email, role }
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Only the admin account can create accounts, dishes, restaurants/branches, and view
// history/analytics. Every other account can only run audits — enforced here at the
// API level, not just hidden in a UI, so it can't be bypassed by calling the API directly.
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

function signToken(account) {
  return jwt.sign(
    { id: account.id, name: account.name, email: account.email, role: account.role },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
}

module.exports = { requireAuth, requireAdmin, signToken };
