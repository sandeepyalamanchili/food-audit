/* ══════════════════════════════════════════════════════════════
   API CLIENT — every call to the real backend goes through here.
   ══════════════════════════════════════════════════════════════ */
const AUTH_TOKEN_KEY = 'foodAuditToken';
const AUTH_USER_KEY = 'foodAuditUser';

// Strip any trailing slash(es) from the configured API base URL so
// `${base}${path}` never produces a double slash (which some hosts,
// including this backend, treat as a different/unmatched route).
function apiBase() {
  return String(window.API_BASE_URL || '').replace(/\/+$/, '');
}

function getToken() { return localStorage.getItem(AUTH_TOKEN_KEY); }
function getStoredUser() {
  try { return JSON.parse(localStorage.getItem(AUTH_USER_KEY) || 'null'); }
  catch (e) { return null; }
}
function setSession(token, user) {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
}
function clearSession() {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
}

/**
 * Call the API. `body` may be a plain object (sent as JSON) or a FormData instance
 * (sent as-is, for photo uploads). Throws an Error with the server's message on failure.
 */
async function api(method, path, body) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let fetchBody;
  if (body instanceof FormData) {
    fetchBody = body; // browser sets the multipart Content-Type header itself
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  const res = await fetch(`${apiBase()}${path}`, { method, headers, body: fetchBody });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : await res.text();

  if (!res.ok) {
    const message = isJson && data && data.error ? data.error : `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Convenience wrapper for downloading a file that requires the Authorization header
// (a plain <a href> can't send custom headers, so this fetches as a blob instead).
async function apiDownload(path, filename) {
  const token = getToken();
  const res = await fetch(`${apiBase()}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
