const BASE = 'http://localhost:4000';
const fs = require('fs');

const results = [];
function check(label, cond) { results.push({ label, pass: !!cond }); }

async function api(method, path, { token, body, isForm, expectStatus } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let fetchBody = body;
  if (body && !isForm) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body: fetchBody });
  let json = null;
  try { json = await res.json(); } catch (e) { /* non-JSON (e.g. CSV) */ }
  if (expectStatus) check(`${method} ${path} -> ${expectStatus}`, res.status === expectStatus);
  return { status: res.status, json, res };
}

function formWithFile(fields, fileField, filePath, filename) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const buf = fs.readFileSync(filePath);
  form.append(fileField, new Blob([buf], { type: 'image/jpeg' }), filename);
  return form;
}

(async () => {
  // ---- Health ----
  const health = await api('GET', '/api/health');
  check('Health check responds ok', health.json && health.json.ok === true);

  // ---- Login as seeded admin ----
  const badLogin = await api('POST', '/api/auth/login', { body: { email: 'admin@foodaudit.com', password: 'wrong' } });
  check('Wrong password rejected with 401', badLogin.status === 401);

  const login = await api('POST', '/api/auth/login', { body: { email: 'admin@foodaudit.com', password: 'admin1234' } });
  check('Admin login succeeds', login.status === 200 && !!login.json.token);
  check('Admin login returns role admin', login.json.user.role === 'admin');
  const adminToken = login.json.token;

  // ---- Unauthenticated access is rejected ----
  const noAuth = await api('GET', '/api/dishes');
  check('No token -> 401', noAuth.status === 401);

  // ---- Create a restaurant + branch (admin) ----
  const rest = await api('POST', '/api/locations', { token: adminToken, body: { name: 'Bright Fork Group' } });
  check('Create restaurant succeeds', rest.status === 201);
  const restaurantId = rest.json.restaurant.id;

  const branch = await api('POST', `/api/locations/${restaurantId}/branches`, { token: adminToken, body: { name: 'Downtown' } });
  check('Create branch succeeds', branch.status === 201);
  const branchId = branch.json.branch.id;

  // ---- Dish creation validation: reject a prompt with no point values ----
  const badDishForm = formWithFile({ name: 'Bad Dish', prompt: 'Just make it look nice' }, 'image', '/tmp/red.jpg', 'red.jpg');
  const badDish = await api('POST', '/api/dishes', { token: adminToken, body: badDishForm, isForm: true });
  check('Dish with no scoreable criteria is rejected (400)', badDish.status === 400);

  // ---- Create two real dishes with real reference photos ----
  const redForm = formWithFile({ name: 'Red Sauce Dish', prompt: 'Color (50 pts)\nPlating (50 pts)' }, 'image', '/tmp/red.jpg', 'red.jpg');
  const redDish = await api('POST', '/api/dishes', { token: adminToken, body: redForm, isForm: true });
  check('Red dish created', redDish.status === 201);
  check('Red dish has a learned reference photo URL', !!redDish.json.dish.refImageUrl);
  const redDishId = redDish.json.dish.id;

  const greenForm = formWithFile({ name: 'Green Herb Dish', prompt: 'Color (50 pts)\nPlating (50 pts)' }, 'image', '/tmp/green.jpg', 'green.jpg');
  const greenDish = await api('POST', '/api/dishes', { token: adminToken, body: greenForm, isForm: true });
  check('Green dish created', greenDish.status === 201);
  const greenDishId = greenDish.json.dish.id;

  const dishList = await api('GET', '/api/dishes', { token: adminToken });
  check('Dish list shows both dishes', dishList.json.dishes.length === 2);

  // ---- Run a real audit with a genuinely red photo -> should identify Red Sauce Dish ----
  const auditForm = formWithFile({ restaurantId, branchId }, 'image', '/tmp/red.jpg', 'audit_red.jpg');
  const audit = await api('POST', '/api/audits', { token: adminToken, body: auditForm, isForm: true });
  check('Audit runs successfully', audit.status === 201);
  check('Audit correctly identified the matching dish', audit.json.audit.dishName === 'Red Sauce Dish');
  check('Audit confidence is high for an exact-ish match', audit.json.audit.confidence > 0.8);
  check('Audit scored every criterion from the prompt (2 criteria)', audit.json.audit.criteria.length === 2);
  check('Audit has a real image URL', !!audit.json.audit.imageUrl);

  // ---- Dish learning: sample count should have incremented ----
  const dishListAfter = await api('GET', '/api/dishes', { token: adminToken });
  const redAfter = dishListAfter.json.dishes.find((d) => d.id === redDishId);
  check('Dish learned from the audit (sampleCount incremented)', redAfter.sampleCount === 2);

  // ---- Reassign the audit to the wrong dish on purpose, verify it updates ----
  const reassign = await api('PUT', `/api/audits/${audit.json.audit.id}/reassign`, { token: adminToken, body: { dishId: greenDishId } });
  check('Reassign succeeds', reassign.status === 200);
  check('Reassign changed the dish name', reassign.json.audit.dishName === 'Green Herb Dish');
  check('Reassign clears low-confidence flag', reassign.json.audit.lowConfidence === false);

  // ---- Admin-only history/analytics ----
  const history = await api('GET', '/api/audits', { token: adminToken });
  check('Admin can view history', history.status === 200 && history.json.audits.length === 1);

  const stats = await api('GET', '/api/dashboard/stats', { token: adminToken });
  check('Admin can view analytics', stats.status === 200 && stats.json.total === 1);

  const csv = await api('GET', '/api/dashboard/export.csv', { token: adminToken });
  check('Admin can export CSV', csv.status === 200);

  // ---- Create a restricted (auditor) account ----
  const newAccount = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Line Cook Dana', email: 'dana@brightforkgroup.com', password: 'pass1234' } });
  check('Account creation succeeds', newAccount.status === 201);
  check('New account is forced to role auditor', newAccount.json.account.role === 'auditor');

  // ---- Non-admin cannot create accounts (even if they somehow got a valid token) ----
  const auditorLogin = await api('POST', '/api/auth/login', { body: { email: 'dana@brightforkgroup.com', password: 'pass1234' } });
  check('Auditor login succeeds', auditorLogin.status === 200);
  const auditorToken = auditorLogin.json.token;

  const auditorTriesCreateAccount = await api('POST', '/api/accounts', { token: auditorToken, body: { name: 'Hacker', email: 'x@x.com', password: 'whatever' } });
  check('Auditor cannot create accounts (403)', auditorTriesCreateAccount.status === 403);

  const auditorTriesHistory = await api('GET', '/api/audits', { token: auditorToken });
  check('Auditor cannot view history (403)', auditorTriesHistory.status === 403);

  const auditorTriesStats = await api('GET', '/api/dashboard/stats', { token: auditorToken });
  check('Auditor cannot view analytics (403)', auditorTriesStats.status === 403);

  const auditorTriesCreateDish = await api('POST', '/api/dishes', { token: auditorToken, body: formWithFile({ name: 'X', prompt: 'Y (10 pts)' }, 'image', '/tmp/red.jpg', 'r.jpg'), isForm: true });
  check('Auditor cannot create dishes (403)', auditorTriesCreateDish.status === 403);

  const auditorTriesDeleteRestaurant = await api('DELETE', `/api/locations/${restaurantId}`, { token: auditorToken });
  check('Auditor cannot delete restaurants (403)', auditorTriesDeleteRestaurant.status === 403);

  // ---- But auditor CAN run an audit — the one thing they're allowed to do ----
  const auditorAuditForm = formWithFile({ restaurantId, branchId }, 'image', '/tmp/green.jpg', 'audit_green.jpg');
  const auditorAudit = await api('POST', '/api/audits', { token: auditorToken, body: auditorAuditForm, isForm: true });
  check('Auditor CAN run an audit', auditorAudit.status === 201);
  check('Auditor audit correctly identified the dish', auditorAudit.json.audit.dishName === 'Green Herb Dish');

  // ---- Auditor can only reassign their own audits, not someone else's ----
  const auditorReassignOwn = await api('PUT', `/api/audits/${auditorAudit.json.audit.id}/reassign`, { token: auditorToken, body: { dishId: redDishId } });
  check('Auditor can reassign their own audit', auditorReassignOwn.status === 200);

  const auditorReassignOthers = await api('PUT', `/api/audits/${audit.json.audit.id}/reassign`, { token: auditorToken, body: { dishId: redDishId } });
  check('Auditor cannot reassign someone else\'s audit (403)', auditorReassignOthers.status === 403);

  // ---- Admin can still delete accounts, but not the admin account itself ----
  const deleteAdminSelf = await api('DELETE', `/api/accounts/${login.json.user.id}`, { token: adminToken });
  check("Can't delete the admin account (403)", deleteAdminSelf.status === 403);

  const deleteDana = await api('DELETE', `/api/accounts/${newAccount.json.account.id}`, { token: adminToken });
  check('Admin can delete a restricted account', deleteDana.status === 200);

  // ---- Forgot password flow ----
  const secondAccount = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Line Cook Sam', email: 'sam@brightforkgroup.com', password: 'original123' } });
  check('Second account created for password-reset test', secondAccount.status === 201);
  const samId = secondAccount.json.account.id;

  const resetReqBadEmail = await api('POST', '/api/auth/request-password-reset', { body: { email: 'nobody@nowhere.com' } });
  check('Reset request for a nonexistent email still returns 200 (no account enumeration)', resetReqBadEmail.status === 200);

  const resetReq = await api('POST', '/api/auth/request-password-reset', { body: { email: 'sam@brightforkgroup.com' } });
  check('Sam can request a password reset without logging in', resetReq.status === 200);

  const noAuthRequests = await api('GET', '/api/accounts/password-reset-requests');
  check('Viewing reset requests requires auth (401)', noAuthRequests.status === 401);

  const pendingRequests = await api('GET', '/api/accounts/password-reset-requests', { token: adminToken });
  check('Admin sees Sam\'s pending reset request', pendingRequests.json.requests.some((r) => r.email === 'sam@brightforkgroup.com'));

  // Duplicate request shouldn't create a second pending row for the same account
  await api('POST', '/api/auth/request-password-reset', { body: { email: 'sam@brightforkgroup.com' } });
  const pendingAfterDup = await api('GET', '/api/accounts/password-reset-requests', { token: adminToken });
  check('Duplicate request does not create a second pending entry', pendingAfterDup.json.requests.filter((r) => r.email === 'sam@brightforkgroup.com').length === 1);

  const auditorTriesSetPassword = await api('PUT', `/api/accounts/${samId}/password`, { token: auditorToken, body: { newPassword: 'hacked123' } });
  check('Non-admin cannot set another account\'s password (403)', auditorTriesSetPassword.status === 403);

  const setPassword = await api('PUT', `/api/accounts/${samId}/password`, { token: adminToken, body: { newPassword: 'newpass456' } });
  check('Admin can set a new password for Sam', setPassword.status === 200);

  const pendingAfterReset = await api('GET', '/api/accounts/password-reset-requests', { token: adminToken });
  check('Resetting the password auto-resolves the pending request', !pendingAfterReset.json.requests.some((r) => r.email === 'sam@brightforkgroup.com'));

  const oldPasswordLogin = await api('POST', '/api/auth/login', { body: { email: 'sam@brightforkgroup.com', password: 'original123' } });
  check('Old password no longer works after reset', oldPasswordLogin.status === 401);

  const newPasswordLogin = await api('POST', '/api/auth/login', { body: { email: 'sam@brightforkgroup.com', password: 'newpass456' } });
  check('New password works after reset', newPasswordLogin.status === 200);

  // ---- Admin account creation requires the correct PIN ----
  const wrongPin = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Fake Admin', email: 'fake-admin@brightforkgroup.com', password: 'pass1234', role: 'admin', pin: '1234' } });
  check('Creating an admin account with the wrong PIN is rejected (403)', wrongPin.status === 403);

  const noPin = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Fake Admin 2', email: 'fake-admin2@brightforkgroup.com', password: 'pass1234', role: 'admin' } });
  check('Creating an admin account with no PIN is rejected (403)', noPin.status === 403);

  const rightPin = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Second Admin', email: 'second-admin@brightforkgroup.com', password: 'pass1234', role: 'admin', pin: '0000' } });
  check('Creating an admin account with the correct default PIN (0000) succeeds', rightPin.status === 201);
  check('New account actually has role admin', rightPin.status === 201 && rightPin.json.account.role === 'admin');

  const secondAdminLogin = await api('POST', '/api/auth/login', { body: { email: 'second-admin@brightforkgroup.com', password: 'pass1234' } });
  check('The new admin account can log in as admin', secondAdminLogin.status === 200 && secondAdminLogin.json.user.role === 'admin');

  // ---- Changing the admin PIN ----
  const auditorTriesChangePin = await api('PUT', '/api/accounts/admin-pin', { token: auditorToken, body: { currentPin: '0000', newPin: '9999' } });
  check('Non-admin cannot change the admin PIN (403)', auditorTriesChangePin.status === 403);

  const wrongCurrentPin = await api('PUT', '/api/accounts/admin-pin', { token: adminToken, body: { currentPin: '1111', newPin: '9999' } });
  check('Changing the PIN with the wrong current PIN is rejected (403)', wrongCurrentPin.status === 403);

  const changePin = await api('PUT', '/api/accounts/admin-pin', { token: adminToken, body: { currentPin: '0000', newPin: '9999' } });
  check('Admin can change the PIN with the correct current PIN', changePin.status === 200);

  const createAdminWithOldPin = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Third Admin', email: 'third-admin@brightforkgroup.com', password: 'pass1234', role: 'admin', pin: '0000' } });
  check('Old PIN no longer works after it is changed', createAdminWithOldPin.status === 403);

  const createAdminWithNewPin = await api('POST', '/api/accounts', { token: adminToken, body: { name: 'Third Admin', email: 'third-admin@brightforkgroup.com', password: 'pass1234', role: 'admin', pin: '9999' } });
  check('New PIN works for creating an admin account', createAdminWithNewPin.status === 201);

  // ---- Report ----
  console.log('\n==================== BACKEND API TEST RESULTS ====================');
  let fails = 0;
  for (const r of results) {
    console.log((r.pass ? '  PASS  ' : '  FAIL  ') + r.label);
    if (!r.pass) fails++;
  }
  console.log('====================================================================');
  console.log(`${results.length - fails}/${results.length} checks passed.`);
  process.exit(fails > 0 ? 1 : 0);
})().catch((e) => { console.error('TEST SCRIPT THREW:', e); process.exit(2); });
