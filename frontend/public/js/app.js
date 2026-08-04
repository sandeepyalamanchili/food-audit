/* ══════════════════════════════════════════════════════════════
   STATE — populated from the real API, not local/browser storage.
   ══════════════════════════════════════════════════════════════ */
const state = {
  user: null,        // { id, name, email, role }
  dishes: [],         // [{ id, name, prompt, refImageUrl, sampleCount, createdAt }]
  audits: [],          // only populated for admins (history/analytics)
  locations: [],
  accounts: [],
  passwordResetRequests: [],
  selectedRestaurantId: '',
  selectedBranchId: '',
  editingDishId: null,
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* Live "you're about to define these criteria" preview as the admin types a marking
 * prompt — purely a UX hint; the backend re-parses and validates the real prompt itself. */
function parseCriteria(text) {
  const criteria = [];
  const lines = (text || '').split(/\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^deduct/i.test(line)) continue;
    const m = line.match(/(\d+)\s*pts?\b/i);
    if (!m) continue;
    let name = line.slice(0, m.index).trim();
    name = name.replace(/^[•\-*]+/, '').trim();
    name = name.replace(/[:\-–(]+$/, '').trim();
    if (name) criteria.push({ name, pts: parseInt(m[1], 10) });
  }
  return criteria;
}
function scoreClassOf(ratioPct) { if (ratioPct >= 85) return 'high'; if (ratioPct >= 65) return 'mid'; return 'low'; }
function verdictClassOf(v) { return v === 'Pass' ? 'pass' : v === 'Fail' ? 'fail' : 'warn'; }

let toastTimer = null;
function toast(msg, type) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (type ? ' ' + type : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}

/* ══════════════════════════════════════════════════════════════
   THEME (local to this browser — a real preference, uses localStorage
   since this is a genuine standalone site, not a sandboxed preview)
   ══════════════════════════════════════════════════════════════ */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const isLight = theme === 'light';
  const icon = isLight ? '☀️' : '🌙';
  const label = isLight ? 'Light mode' : 'Dark mode';
  const i1 = document.getElementById('theme-toggle-icon'); if (i1) i1.textContent = icon;
  const l1 = document.getElementById('theme-toggle-label'); if (l1) l1.textContent = label;
  const i2 = document.getElementById('theme-toggle-icon-login'); if (i2) i2.textContent = icon;
  const l2 = document.getElementById('theme-toggle-label-login'); if (l2) l2.textContent = label;
}
function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = current === 'light' ? 'dark' : 'light';
  applyTheme(next);
  localStorage.setItem('foodAuditTheme', next);
}

/* ══════════════════════════════════════════════════════════════
   AUTH
   ══════════════════════════════════════════════════════════════ */
async function login(email, password) {
  const data = await api('POST', '/api/auth/login', { email, password });
  setSession(data.token, data.user);
  state.user = data.user;
  return data.user;
}
function logout() {
  clearSession();
  state.user = null;
  state.dishes = []; state.audits = []; state.locations = []; state.accounts = []; state.passwordResetRequests = [];
  document.querySelector('[data-gate="app"]').classList.remove('active');
  document.querySelector('[data-gate="login"]').classList.remove('hidden');
  document.getElementById('login-email').value = '';
  document.getElementById('login-password').value = '';
}
function applyRoleVisibility() {
  const isAdmin = !!(state.user && state.user.role === 'admin');
  document.querySelectorAll('.nav-item').forEach(btn => {
    if (btn.dataset.view === 'audit') { btn.classList.remove('hidden'); return; }
    btn.classList.toggle('hidden', !isAdmin);
  });
}

async function enterApp(user) {
  document.getElementById('user-name').textContent = user.name;
  document.getElementById('user-email').textContent = user.email;
  applyRoleVisibility();
  document.querySelector('[data-gate="login"]').classList.add('hidden');
  document.querySelector('[data-gate="app"]').classList.add('active');

  await Promise.all([loadLocations(), loadDishes()]);
  renderPicker();
  renderDishGrid();
  if (user.role === 'admin') {
    await Promise.all([loadAccountsAndRequests(), loadAudits()]);
  }
  showView('audit', document.querySelector('[data-view="audit"]'));
}

document.getElementById('login-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  try {
    const user = await login(email, password);
    await enterApp(user);
  } catch (err) {
    toast(err.message || 'Login failed', 'err');
  }
});

/* ══════════════════════════════════════════════════════════════
   NAV
   ══════════════════════════════════════════════════════════════ */
function showView(name, btn) {
  if (state.user && state.user.role !== 'admin' && name !== 'audit') {
    name = 'audit';
    btn = document.querySelector('[data-view="audit"]');
  }
  document.querySelectorAll('.view-pane').forEach(el => el.classList.remove('active'));
  document.getElementById('view-' + name).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  btn.classList.add('active');
  document.querySelector('.sidebar').classList.remove('open');
  if (name === 'history') renderHistory();
  if (name === 'analytics') dashRender();
  if (name === 'locations') renderLocations();
  if (name === 'library') renderDishGrid();
  if (name === 'accounts') renderAccounts();
}

/* ══════════════════════════════════════════════════════════════
   LOCATION PICKER (sidebar)
   ══════════════════════════════════════════════════════════════ */
function renderPicker() {
  const rSel = document.getElementById('picker-restaurant');
  const bSel = document.getElementById('picker-branch');
  const hint = document.getElementById('picker-hint');
  rSel.innerHTML = '';
  if (state.locations.length === 0) {
    rSel.innerHTML = '<option value="">No restaurants yet</option>';
    bSel.innerHTML = '<option value="">No branches yet</option>';
    rSel.disabled = true; bSel.disabled = true;
    hint.textContent = 'Add one under "Restaurants & Branches" →';
  } else {
    rSel.disabled = false;
    rSel.innerHTML = state.locations.map(r => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join('');
    if (!state.locations.find(r => r.id === state.selectedRestaurantId)) state.selectedRestaurantId = state.locations[0].id;
    rSel.value = state.selectedRestaurantId;
    const rest = state.locations.find(r => r.id === state.selectedRestaurantId);
    if (rest && rest.branches.length) {
      bSel.disabled = false;
      bSel.innerHTML = rest.branches.map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join('');
      if (!rest.branches.find(b => b.id === state.selectedBranchId)) state.selectedBranchId = rest.branches[0].id;
      bSel.value = state.selectedBranchId;
      hint.textContent = '';
    } else {
      bSel.disabled = true; bSel.innerHTML = '<option value="">No branches yet</option>';
      state.selectedBranchId = '';
      hint.textContent = '';
    }
  }
  renderAuditLocationBanner();
}
function onPickerRestaurant() {
  state.selectedRestaurantId = document.getElementById('picker-restaurant').value;
  const rest = state.locations.find(r => r.id === state.selectedRestaurantId);
  state.selectedBranchId = rest && rest.branches[0] ? rest.branches[0].id : '';
  renderPicker();
}
function onPickerBranch() {
  state.selectedBranchId = document.getElementById('picker-branch').value;
  renderAuditLocationBanner();
}
function currentLocation() {
  const rest = state.locations.find(r => r.id === state.selectedRestaurantId);
  const branch = rest ? rest.branches.find(b => b.id === state.selectedBranchId) : null;
  return { rest, branch };
}
function renderAuditLocationBanner() {
  const { rest, branch } = currentLocation();
  const warn = document.getElementById('audit-location-warning');
  const chip = document.getElementById('audit-location-chip');
  if (rest && branch) {
    warn.classList.add('hidden');
    chip.classList.remove('hidden');
    chip.textContent = `⌂ ${rest.name} · ${branch.name}`;
  } else {
    warn.classList.remove('hidden');
    chip.classList.add('hidden');
  }
}

/* ══════════════════════════════════════════════════════════════
   LOCATIONS — restaurants & branches
   ══════════════════════════════════════════════════════════════ */
async function loadLocations() {
  const data = await api('GET', '/api/locations');
  state.locations = data.restaurants;
}
async function addRestaurant() {
  const input = document.getElementById('new-restaurant-name');
  const name = input.value.trim();
  if (!name) return toast('Give the restaurant a name', 'err');
  try {
    await api('POST', '/api/locations', { name });
    input.value = '';
    await loadLocations();
    renderLocations();
    renderPicker();
    toast('Restaurant added', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
async function deleteRestaurant(id) {
  const r = state.locations.find(x => x.id === id);
  if (!r) return;
  if (!confirm(`Delete "${r.name}" and all its branches?`)) return;
  try {
    await api('DELETE', `/api/locations/${id}`);
    await loadLocations();
    renderLocations();
    renderPicker();
    toast('Restaurant deleted');
  } catch (err) { toast(err.message, 'err'); }
}
async function addBranch(restaurantId) {
  const input = document.getElementById('new-branch-' + restaurantId);
  const name = input.value.trim();
  if (!name) return toast('Give the branch a name', 'err');
  try {
    await api('POST', `/api/locations/${restaurantId}/branches`, { name });
    await loadLocations();
    renderLocations();
    renderPicker();
    toast('Branch added', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
async function deleteBranch(restaurantId, branchId) {
  if (!confirm('Delete this branch?')) return;
  try {
    await api('DELETE', `/api/locations/${restaurantId}/branches/${branchId}`);
    await loadLocations();
    renderLocations();
    renderPicker();
    toast('Branch deleted');
  } catch (err) { toast(err.message, 'err'); }
}
function renderLocations() {
  const list = document.getElementById('locations-list');
  if (state.locations.length === 0) {
    list.innerHTML = `<div class="empty"><div class="empty-icon">⌂</div><div class="empty-title">No restaurants yet</div><div class="empty-body">Add one above to start tagging audits by location.</div></div>`;
    return;
  }
  list.innerHTML = state.locations.map(r => `
    <div class="card">
      <div class="location-card-header">
        <div class="location-card-title">${escapeHtml(r.name)}</div>
        <div class="location-card-actions"><button class="btn btn-danger btn-sm" data-action="delete-restaurant" data-id="${r.id}">Delete</button></div>
      </div>
      <div class="branch-list">
        ${r.branches.map(b => `
          <div class="branch-row">
            <span class="branch-name">${escapeHtml(b.name)}</span>
            <div class="branch-actions"><button class="btn btn-danger btn-sm" data-action="delete-branch" data-restaurant-id="${r.id}" data-branch-id="${b.id}">Delete</button></div>
          </div>
        `).join('')}
      </div>
      <div class="row" style="margin-top:14px;">
        <input type="text" id="new-branch-${r.id}" placeholder="New branch name">
        <button class="btn btn-outline" style="flex:0 0 auto;" data-action="add-branch" data-restaurant-id="${r.id}">Add Branch</button>
      </div>
    </div>
  `).join('');
}

/* ══════════════════════════════════════════════════════════════
   LIBRARY — dishes
   ══════════════════════════════════════════════════════════════ */
let pendingDishFile = null;

document.getElementById('dish-prompt').addEventListener('input', renderCriteriaPreview);
function renderCriteriaPreview() {
  const text = document.getElementById('dish-prompt').value;
  const criteria = parseCriteria(text);
  const el = document.getElementById('dish-criteria-preview');
  if (criteria.length === 0) { el.innerHTML = ''; return; }
  const total = criteria.reduce((s, c) => s + c.pts, 0);
  el.innerHTML = `<div class="input-hint" style="color:var(--text-secondary);">Parsed ${criteria.length} criteria · ${total} pts total: ${criteria.map(c => `<b style="color:var(--text-primary)">${escapeHtml(c.name)}</b> (${c.pts})`).join(', ')}</div>`;
}

document.getElementById('dish-dropzone').addEventListener('click', () => document.getElementById('dish-file-input').click());
document.getElementById('dish-dropzone').addEventListener('dragover', e => e.preventDefault());
document.getElementById('dish-dropzone').addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleDishFile(f); });
document.getElementById('dish-file-input').addEventListener('change', e => { const f = e.target.files[0]; if (f) handleDishFile(f); e.target.value = ''; });

function handleDishFile(file) {
  pendingDishFile = file;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById('dish-dropzone').innerHTML = `<img src="${reader.result}" style="max-height:140px; border-radius:6px;" id="dish-dropzone-inner-img">`;
  };
  reader.readAsDataURL(file);
}

async function loadDishes() {
  const data = await api('GET', '/api/dishes');
  state.dishes = data.dishes;
  refreshEngineSampleCount();
}
function refreshEngineSampleCount() {
  const total = state.dishes.reduce((s, d) => s + (d.sampleCount || 0), 0);
  const el = document.getElementById('engine-samples');
  if (el) el.textContent = total;
}

async function saveDish() {
  const name = document.getElementById('dish-name').value.trim();
  const prompt = document.getElementById('dish-prompt').value.trim();
  if (!name) return toast('Give the dish a name', 'err');
  if (!prompt) return toast('The marking prompt is required', 'err');

  const form = new FormData();
  form.append('name', name);
  form.append('prompt', prompt);
  if (pendingDishFile) form.append('image', pendingDishFile);

  try {
    if (state.editingDishId) {
      await api('PUT', `/api/dishes/${state.editingDishId}`, form);
      toast('Dish updated', 'ok');
    } else {
      if (!pendingDishFile) return toast('A reference photo is required', 'err');
      await api('POST', '/api/dishes', form);
      toast('Dish saved', 'ok');
    }
    await loadDishes();
    cancelDishEdit();
    renderDishGrid();
  } catch (err) { toast(err.message, 'err'); }
}

function cancelDishEdit() {
  state.editingDishId = null;
  pendingDishFile = null;
  document.getElementById('dish-name').value = '';
  document.getElementById('dish-prompt').value = '';
  document.getElementById('dish-criteria-preview').innerHTML = '';
  document.getElementById('dish-form-title').textContent = 'New Dish';
  document.getElementById('dish-save-btn').textContent = 'Save Dish';
  document.getElementById('dish-cancel-btn').classList.add('hidden');
  document.getElementById('dish-dropzone').innerHTML = `<div id="dish-dropzone-inner"><div class="drop-icon">📸</div><div class="drop-title">Drop the gold-standard photo here</div><div class="drop-hint">or click to browse · JPG/PNG</div></div>`;
}

function startEditDish(id) {
  const d = state.dishes.find(x => x.id === id);
  if (!d) return;
  state.editingDishId = id;
  pendingDishFile = null;
  document.getElementById('dish-name').value = d.name;
  document.getElementById('dish-prompt').value = d.prompt;
  renderCriteriaPreview();
  document.getElementById('dish-form-title').textContent = 'Edit Dish';
  document.getElementById('dish-save-btn').textContent = 'Update Dish';
  document.getElementById('dish-cancel-btn').classList.remove('hidden');
  document.getElementById('dish-dropzone').innerHTML = d.refImageUrl
    ? `<img src="${window.API_BASE_URL}${d.refImageUrl}" style="max-height:140px; border-radius:6px;">`
    : `<div id="dish-dropzone-inner"><div class="drop-icon">📸</div><div class="drop-title">Drop a new reference photo</div></div>`;
  document.querySelector('[data-view="library"]').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function deleteDish(id) {
  const d = state.dishes.find(x => x.id === id);
  if (!d) return;
  if (!confirm(`Delete "${d.name}"? Past audit history will remain.`)) return;
  try {
    await api('DELETE', `/api/dishes/${id}`);
    await loadDishes();
    renderDishGrid();
    toast('Dish deleted');
  } catch (err) { toast(err.message, 'err'); }
}

function renderDishGrid() {
  document.getElementById('dish-count-title').textContent = `Saved Dishes · ${state.dishes.length}`;
  const grid = document.getElementById('dish-grid');
  if (state.dishes.length === 0) {
    grid.outerHTML = `<div class="empty" id="dish-grid"><div class="empty-icon">⬡</div><div class="empty-title">No dishes yet</div><div class="empty-body">Add your first dish above to start running audits.</div></div>`;
    return;
  }
  if (grid.classList.contains('empty')) grid.outerHTML = `<div class="dish-grid" id="dish-grid"></div>`;
  document.getElementById('dish-grid').innerHTML = state.dishes.map(d => `
    <div class="dish-card">
      <div class="dish-thumb" style="background-image:url('${d.refImageUrl ? window.API_BASE_URL + d.refImageUrl : ''}')"></div>
      <div class="dish-body">
        <div class="dish-name">${escapeHtml(d.name)}</div>
        <div class="dish-meta">${new Date(d.createdAt).toLocaleDateString()} · ${d.sampleCount || 1} learned photo${(d.sampleCount||1) === 1 ? '' : 's'}</div>
        <div class="dish-actions">
          <button class="btn btn-outline btn-sm" data-action="edit-dish" data-id="${d.id}">Edit</button>
          <button class="btn btn-danger btn-sm" data-action="delete-dish" data-id="${d.id}">Delete</button>
        </div>
      </div>
    </div>
  `).join('');
}

/* ══════════════════════════════════════════════════════════════
   AUDIT
   ══════════════════════════════════════════════════════════════ */
document.getElementById('audit-dropzone').addEventListener('click', () => document.getElementById('audit-file-input').click());
document.getElementById('audit-dropzone').addEventListener('dragover', e => e.preventDefault());
document.getElementById('audit-dropzone').addEventListener('drop', e => { e.preventDefault(); handleAuditFiles(e.dataTransfer.files); });
document.getElementById('audit-file-input').addEventListener('change', e => { handleAuditFiles(e.target.files); e.target.value = ''; });

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleAuditFiles(fileList) {
  const { rest, branch } = currentLocation();
  if (!rest || !branch) { toast('Pick a restaurant and branch first', 'err'); return; }
  if (state.dishes.length === 0) { toast('Add at least one dish in the Library first', 'err'); return; }

  const files = Array.from(fileList);
  for (const file of files) {
    const queueId = Math.random().toString(36).slice(2);
    const previewUrl = await readAsDataUrl(file).catch(() => null);
    addQueueItem(queueId, previewUrl, 'analyzing');

    try {
      const form = new FormData();
      form.append('restaurantId', rest.id);
      form.append('branchId', branch.id);
      form.append('image', file);
      const data = await api('POST', '/api/audits', form);
      updateQueueItem(queueId, previewUrl, 'done');
      renderResultCard(data.audit);
      state.audits.unshift(data.audit);
    } catch (err) {
      updateQueueItem(queueId, previewUrl, 'error');
      toast(err.message || 'Audit failed', 'err');
    }
  }
}
function addQueueItem(id, thumb, status) {
  const q = document.getElementById('audit-queue');
  const div = document.createElement('div');
  div.className = 'queue-item';
  div.id = 'q-' + id;
  div.innerHTML = `${thumb ? `<img src="${thumb}">` : `<div style="width:100px;height:100px;border-radius:6px;background:var(--surface-2);"></div>`}<div class="queue-status">${status}</div>`;
  q.prepend(div);
}
function updateQueueItem(id, thumb, status) {
  const div = document.getElementById('q-' + id);
  if (!div) return;
  div.innerHTML = `${thumb ? `<img src="${thumb}">` : `<div style="width:100px;height:100px;border-radius:6px;background:var(--surface-2);"></div>`}<div class="queue-status ${status === 'done' ? 'done' : status === 'error' ? 'error' : 'scoring'}">${status}</div>`;
}

function renderResultCard(audit) {
  const container = document.getElementById('audit-results');
  const card = document.createElement('div');
  card.className = 'result-card ' + verdictClassOf(audit.verdict);
  card.id = 'result-' + audit.id;
  const imgSrc = audit.imageUrl ? window.API_BASE_URL + audit.imageUrl : '';
  const dishOptions = state.dishes.map(d => `<option value="${d.id}" ${d.id === audit.dishId ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('');

  card.innerHTML = `
    <div class="stamp ${verdictClassOf(audit.verdict)}"><div class="stamp-pct">${audit.pct}%</div><div class="stamp-lbl">${audit.verdict}</div></div>
    <div class="result-header">
      <img src="${imgSrc}">
      <div class="result-info">
        <div class="result-dish">${escapeHtml(audit.dishName)}</div>
        <div class="result-pts">${audit.total} / ${audit.maxTotal} pts · matched at ${Math.round(audit.confidence * 100)}% confidence</div>
        <div class="result-location">⌂ ${escapeHtml(audit.branchName)} · audited just now by ${escapeHtml(audit.auditorName || state.user.name)}</div>
      </div>
    </div>
    ${audit.criteria.map(c => `
      <div class="crit-row">
        <div class="crit-name-wrap"><div class="crit-name">${escapeHtml(c.name)}</div><div class="crit-comment">${c.comment}</div></div>
        <div class="crit-score ${scoreClassOf(Math.round(c.score / c.pts * 100))}">${c.score} / ${c.pts}</div>
      </div>
    `).join('')}
    <div class="reassign-row">
      ${audit.lowConfidence ? 'Low-confidence match — not the right dish?' : 'Wrong dish?'} <select data-action="reassign-audit" data-audit-id="${audit.id}">${dishOptions}</select>
    </div>
  `;
  container.prepend(card);
}

async function reassignAudit(auditId, newDishId) {
  try {
    const data = await api('PUT', `/api/audits/${auditId}/reassign`, { dishId: newDishId });
    const idx = state.audits.findIndex(a => a.id === auditId);
    if (idx >= 0) state.audits[idx] = data.audit;
    document.getElementById('result-' + auditId)?.remove();
    renderResultCard(data.audit);
    toast('Reassigned to ' + data.audit.dishName + ' — this is what the engine learns from next time', 'ok');
    await loadDishes();
  } catch (err) { toast(err.message, 'err'); }
}

/* ══════════════════════════════════════════════════════════════
   HISTORY (admin only)
   ══════════════════════════════════════════════════════════════ */
async function loadAudits() {
  const data = await api('GET', '/api/audits');
  state.audits = data.audits;
}
function populateHistoryFilters() {
  const rSel = document.getElementById('hist-filter-restaurant');
  const bSel = document.getElementById('hist-filter-branch');
  const dSel = document.getElementById('hist-filter-dish');
  rSel.innerHTML = '<option value="">All restaurants</option>' + state.locations.map(r => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join('');
  const branches = [];
  state.locations.forEach(r => r.branches.forEach(b => branches.push(b)));
  bSel.innerHTML = '<option value="">All branches</option>' + branches.map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join('');
  dSel.innerHTML = '<option value="">All dishes</option>' + state.dishes.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
}
function renderHistory() {
  populateHistoryFilters();
  const rF = document.getElementById('hist-filter-restaurant').value;
  const bF = document.getElementById('hist-filter-branch').value;
  const dF = document.getElementById('hist-filter-dish').value;
  const vF = document.getElementById('hist-filter-verdict').value;
  const filtered = state.audits.filter(a =>
    (!rF || a.restaurantId === rF) && (!bF || a.branchId === bF) && (!dF || a.dishId === dF) && (!vF || a.verdict === vF)
  );
  const list = document.getElementById('history-list');
  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty"><div class="empty-icon">◫</div><div class="empty-title">No audits yet</div><div class="empty-body">Run an audit to see it appear here.</div></div>`;
    return;
  }
  list.innerHTML = filtered.map(a => `
    <div class="hist-row">
      <img src="${a.imageUrl ? window.API_BASE_URL + a.imageUrl : ''}">
      <div><div class="hist-dish">${escapeHtml(a.dishName)}</div><div class="hist-date">${new Date(a.createdAt).toLocaleString()} · ${escapeHtml(a.auditorName || '')} · ${escapeHtml(a.branchName)}</div></div>
      <span class="badge ${verdictClassOf(a.verdict)}" style="margin-left:auto; margin-right:10px;">${a.verdict}</span>
      <div class="hist-pct" style="color:var(--${a.verdict === 'Pass' ? 'pass' : a.verdict === 'Fail' ? 'fail' : 'warn'});">${a.pct}%</div>
    </div>
  `).join('');
}
function exportCsv() {
  const rF = document.getElementById('hist-filter-restaurant').value;
  const bF = document.getElementById('hist-filter-branch').value;
  const dF = document.getElementById('hist-filter-dish').value;
  const vF = document.getElementById('hist-filter-verdict').value;
  const filtered = state.audits.filter(a =>
    (!rF || a.restaurantId === rF) && (!bF || a.branchId === bF) && (!dF || a.dishId === dF) && (!vF || a.verdict === vF)
  );
  if (filtered.length === 0) return toast('No audits match the current filters', 'err');
  const header = ['Date', 'Restaurant', 'Branch', 'Dish', 'Score', 'Max', 'Percent', 'Verdict', 'Auditor'];
  const rows = filtered.map(a => [new Date(a.createdAt).toISOString(), a.restaurantName, a.branchName, a.dishName, a.total, a.maxTotal, a.pct + '%', a.verdict, a.auditorName]);
  const csv = [header, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'food-audit-export.csv';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast('Exported ' + filtered.length + ' audits', 'ok');
}

/* ══════════════════════════════════════════════════════════════
   ACCOUNTS (admin only)
   ══════════════════════════════════════════════════════════════ */
async function loadAccountsAndRequests() {
  const [accountsData, requestsData] = await Promise.all([
    api('GET', '/api/accounts'),
    api('GET', '/api/accounts/password-reset-requests'),
  ]);
  state.accounts = accountsData.accounts;
  state.passwordResetRequests = requestsData.requests;
}
async function addAccount() {
  const name = document.getElementById('new-account-name').value.trim();
  const email = document.getElementById('new-account-email').value.trim();
  const password = document.getElementById('new-account-password').value;
  const wantsAdmin = document.getElementById('new-account-is-admin').checked;
  const pin = document.getElementById('new-account-pin').value.trim();
  try {
    await api('POST', '/api/accounts', { name, email, password, role: wantsAdmin ? 'admin' : 'auditor', pin: wantsAdmin ? pin : undefined });
    document.getElementById('new-account-name').value = '';
    document.getElementById('new-account-email').value = '';
    document.getElementById('new-account-password').value = '';
    document.getElementById('new-account-pin').value = '';
    document.getElementById('new-account-is-admin').checked = false;
    document.getElementById('new-account-pin-wrap').classList.add('hidden');
    await loadAccountsAndRequests();
    renderAccounts();
    toast(wantsAdmin ? 'Admin account created' : 'Account created — it can only access Run Audit', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
async function changeAdminPin() {
  const currentPin = document.getElementById('change-pin-current').value.trim();
  const newPin = document.getElementById('change-pin-new').value.trim();
  try {
    await api('PUT', '/api/accounts/admin-pin', { currentPin, newPin });
    document.getElementById('change-pin-current').value = '';
    document.getElementById('change-pin-new').value = '';
    toast('Admin PIN changed', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
async function deleteAccount(id) {
  const acc = state.accounts.find(a => a.id === id);
  if (!acc) return;
  if (!confirm(`Delete account "${acc.name}"?`)) return;
  try {
    await api('DELETE', `/api/accounts/${id}`);
    await loadAccountsAndRequests();
    renderAccounts();
    toast('Account deleted');
  } catch (err) { toast(err.message, 'err'); }
}
async function setAccountPassword(id) {
  const acc = state.accounts.find(a => a.id === id);
  if (!acc) return;
  const newPassword = prompt(`Set a new password for ${acc.name} (${acc.email}):`);
  if (newPassword === null) return;
  try {
    await api('PUT', `/api/accounts/${id}/password`, { newPassword });
    await loadAccountsAndRequests();
    renderAccounts();
    toast('Password updated for ' + acc.name, 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
async function dismissResetRequest(id) {
  try {
    await api('DELETE', `/api/accounts/password-reset-requests/${id}`);
    await loadAccountsAndRequests();
    renderAccounts();
    toast('Request dismissed');
  } catch (err) { toast(err.message, 'err'); }
}
async function requestPasswordReset() {
  const emailField = document.getElementById('forgot-password-email');
  const email = emailField.value.trim();
  if (!email) return toast('Enter your email', 'err');
  try {
    const data = await api('POST', '/api/auth/request-password-reset', { email });
    emailField.value = '';
    toast(data.message || 'If that account exists, the admin has been notified.', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}
function renderAccounts() {
  const list = document.getElementById('accounts-list');
  const pending = state.passwordResetRequests.slice().sort((a, b) => b.requested_at - a.requested_at);
  const pendingHtml = pending.length ? `
    <div class="card" style="border-color:var(--warn);">
      <div class="card-title" style="color:var(--warn);">Pending Password Reset Requests · ${pending.length}</div>
      ${pending.map(r => `
        <div class="hist-row">
          <div><div class="hist-dish">${escapeHtml(r.name)}</div><div class="hist-date">${escapeHtml(r.email)} · requested ${new Date(r.requested_at).toLocaleString()}</div></div>
          <button class="btn btn-primary btn-sm" style="margin-left:auto;" data-action="set-account-password" data-id="${r.account_id}">Set New Password</button>
          <button class="btn btn-outline btn-sm" data-action="dismiss-reset-request" data-id="${r.id}">Dismiss</button>
        </div>
      `).join('')}
    </div>
  ` : '';
  const title = `<div class="card-title" style="margin-top:8px; margin-bottom:14px; font-size:11px;">All Accounts · ${state.accounts.length}</div>`;
  const accountsHtml = state.accounts.map(a => `
    <div class="hist-row">
      <div style="width:40px;height:40px;border-radius:50%;background:var(--surface-2);display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0;">${escapeHtml((a.name[0] || '?').toUpperCase())}</div>
      <div><div class="hist-dish">${escapeHtml(a.name)}</div><div class="hist-date">${escapeHtml(a.email)}</div></div>
      <span class="badge ${a.role === 'admin' ? 'warn' : 'pass'}" style="margin-left:auto; margin-right:10px;">${a.role === 'admin' ? 'Admin' : 'Auditor · Run Audit only'}</span>
      <button class="btn btn-outline btn-sm" data-action="set-account-password" data-id="${a.id}">Set Password</button>
      ${a.role !== 'admin' ? `<button class="btn btn-danger btn-sm" data-action="delete-account" data-id="${a.id}">Delete</button>` : ''}
    </div>
  `).join('');
  list.innerHTML = pendingHtml + title + accountsHtml;
}

/* ══════════════════════════════════════════════════════════════
   GLOBAL EVENT DELEGATION
   ══════════════════════════════════════════════════════════════ */
document.body.addEventListener('click', function (e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  switch (action) {
    case 'toggle-sidebar': document.querySelector('.sidebar').classList.toggle('open'); break;
    case 'toggle-theme': toggleTheme(); break;
    case 'show-view': showView(el.dataset.view, el); break;
    case 'back-to-login': logout(); break;
    case 'cancel-dish-edit': cancelDishEdit(); break;
    case 'save-dish': saveDish(); break;
    case 'export-csv': exportCsv(); break;
    case 'add-restaurant': addRestaurant(); break;
    case 'edit-dish': startEditDish(el.dataset.id); break;
    case 'delete-dish': deleteDish(el.dataset.id); break;
    case 'delete-restaurant': deleteRestaurant(el.dataset.id); break;
    case 'delete-branch': deleteBranch(el.dataset.restaurantId, el.dataset.branchId); break;
    case 'add-branch': addBranch(el.dataset.restaurantId); break;
    case 'add-account': addAccount(); break;
    case 'delete-account': deleteAccount(el.dataset.id); break;
    case 'toggle-forgot-password': document.getElementById('forgot-password-panel').classList.toggle('hidden'); break;
    case 'request-password-reset': requestPasswordReset(); break;
    case 'set-account-password': setAccountPassword(el.dataset.id); break;
    case 'dismiss-reset-request': dismissResetRequest(el.dataset.id); break;
    case 'change-admin-pin': changeAdminPin(); break;
    default: break;
  }
});
document.body.addEventListener('change', function (e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  switch (el.dataset.action) {
    case 'picker-restaurant': onPickerRestaurant(); break;
    case 'picker-branch': onPickerBranch(); break;
    case 'history-filter': renderHistory(); break;
    case 'reassign-audit': reassignAudit(el.dataset.auditId, el.value); break;
    case 'toggle-admin-pin-field': document.getElementById('new-account-pin-wrap').classList.toggle('hidden', !el.checked); break;
    default: break;
  }
});

/* ══════════════════════════════════════════════════════════════
   INIT
   ══════════════════════════════════════════════════════════════ */
(async function init() {
  applyTheme(localStorage.getItem('foodAuditTheme') || 'light');

  const token = getToken();
  const storedUser = getStoredUser();
  if (token && storedUser) {
    try {
      const me = await api('GET', '/api/auth/me');
      state.user = me.user;
      await enterApp(me.user);
      return;
    } catch (e) {
      clearSession(); // token expired or invalid
    }
  }
})();

/* ══════════════════════════════════════════════════════════════
   MFQIS-STYLE DASHBOARD — ported design, wired to real audit data
   ══════════════════════════════════════════════════════════════ */
let dashState = { item: '__overview__', week: '__all__', branch: '__all_branches__', avgOpen: true, dateOpen: true, branchCompareOpen: true };
const DASH_WEEK_COLORS = { 1: '#5B7A93', 2: '#B98A22', 3: '#B8402C', 4: '#8A5FB0', 5: '#3C7A89', 6: '#4C7A4F' };
const DASH_BRANCH_PALETTE = ['#4C7A4F', '#B98A22', '#5B7A93', '#B8402C', '#8A5FB0', '#3C7A89'];

function dashScoreColor(s) { return s >= 85 ? '#4C7A4F' : (s >= 70 ? '#B98A22' : '#B8402C'); }
function dashBadgeClass(s) { return s >= 85 ? 'g' : (s >= 70 ? 'a' : 'r'); }
function dashAvg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function dashFmt1(n) { return (Math.round(n * 10) / 10).toFixed(1); }
function dashGridCols(n) { return n <= 0 ? 1 : Math.ceil(n / 2); }
function dashShortRange(s, e) {
  const sd = new Date(s), ed = new Date(e);
  const mo = sd.toLocaleDateString(undefined, { month: 'short' });
  return mo + ' ' + sd.getDate() + '–' + ed.getDate();
}

/* Build the dashboard's data model fresh from the app's real state every time it's opened. */
function dashBuildData() {
  const branchList = [];
  state.locations.forEach(r => r.branches.forEach(b => {
    branchList.push({ key: b.id, label: state.locations.length > 1 ? (r.name + ' — ' + b.name) : b.name });
  }));
  const branchColors = {};
  branchList.forEach((b, i) => { branchColors[b.key] = DASH_BRANCH_PALETTE[i % DASH_BRANCH_PALETTE.length]; });

  const sorted = state.audits.slice().sort((a, b) => a.timestamp - b.timestamp);
  const weekOf = {};
  const weekRanges = [];
  if (sorted.length) {
    const anchor = new Date(sorted[0].timestamp);
    const anchorMidnight = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()).getTime();
    const dayMs = 24 * 3600 * 1000;
    let maxWeek = 1;
    state.audits.forEach(a => {
      const days = Math.floor((a.timestamp - anchorMidnight) / dayMs);
      const wk = Math.floor(days / 7) + 1;
      weekOf[a.id] = wk;
      if (wk > maxWeek) maxWeek = wk;
    });
    for (let w = 1; w <= maxWeek; w++) {
      const startMs = anchorMidnight + (w - 1) * 7 * dayMs;
      const endMs = startMs + 6 * dayMs;
      weekRanges.push({ num: w, sub: dashShortRange(startMs, endMs) });
    }
  }

  const rows = state.audits.map(a => {
    const d = new Date(a.timestamp);
    const withRatio = a.criteria.map(c => ({ ...c, ratio: c.pts ? c.score / c.pts : 1 }));
    const low = withRatio.filter(c => c.ratio < 0.85).sort((x, y) => x.ratio - y.ratio);
    return {
      item: a.dishName,
      week: weekOf[a.id] || 1,
      date: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      time: d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
      score: a.pct,
      branch: a.branchId,
      defects: low.map(c => c.name + ' below spec (' + c.score + '/' + c.pts + ')').join('; '),
      flag: low.length ? low[0].name : '',
    };
  });

  const itemOrder = state.dishes.map(d => d.name);

  return { rows, branchList, branchColors, weekRanges, itemOrder };
}

let DASH = null;

function dashGetPool(branchKey) {
  if (branchKey === '__all_branches__') return DASH.rows;
  return DASH.rows.filter(r => r.branch === branchKey);
}
function dashFiltered(item, week) {
  const pool = dashGetPool(dashState.branch);
  return pool.filter(r => (item === '__overview__' || r.item === item) && (week === '__all__' || r.week === week));
}
function dashFilteredBranch(branchKey, item, week) {
  const pool = DASH.rows.filter(r => r.branch === branchKey);
  return pool.filter(r => (item === '__overview__' || r.item === item) && (week === '__all__' || r.week === week));
}

/* ---------- branch tabs ---------- */
function dashRenderBranchTabs() {
  const host = document.getElementById('mfqBranchTabs');
  const tabs = [{ key: '__all_branches__', label: 'All Branches' }].concat(DASH.branchList.map(b => ({ key: b.key, label: b.label })));
  host.innerHTML = tabs.map(t => {
    const n = dashGetPool(t.key).length;
    const active = dashState.branch === t.key ? 'active' : '';
    const empty = n === 0 ? 'empty' : '';
    return `<button class="${active} ${empty}" data-branch="${t.key}">${escapeHtml(t.label)}<span class="bt-n">${n ? ('· ' + n) : '· no data yet'}</span></button>`;
  }).join('');
  host.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      dashState.branch = b.dataset.branch;
      dashState.item = '__overview__';
      dashState.week = '__all__';
      dashRender();
    });
  });
  const sub = document.getElementById('mfqLhSub');
  const n = dashGetPool(dashState.branch).length;
  const label = dashState.branch === '__all_branches__' ? 'All Branches Combined' : (tabs.find(t => t.key === dashState.branch) || {}).label;
  sub.textContent = `${label} · ${DASH.itemOrder.length} menu item${DASH.itemOrder.length === 1 ? '' : 's'}` + (n ? '' : ' · awaiting audit data');
}

/* ---------- week tabs ---------- */
function dashRenderWeekTabs() {
  const host = document.getElementById('mfqWeekTabs');
  const tabs = [{ key: '__all__', label: 'Overview', sub: DASH.weekRanges.length > 1 ? `All ${DASH.weekRanges.length} weeks` : 'All audits' }]
    .concat(DASH.weekRanges.map(w => ({ key: w.num, label: 'Week ' + w.num, sub: w.sub })));
  host.innerHTML = tabs.map(t => {
    const active = dashState.week === t.key ? 'active' : '';
    return `<button class="${active}" data-week="${t.key}">${t.label}<span class="wt-sub">${t.sub}</span></button>`;
  }).join('');
  host.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      const w = b.dataset.week;
      dashState.week = (w === '__all__') ? '__all__' : parseInt(w);
      dashRender();
    });
  });
}

/* ---------- sidebar menu ---------- */
function dashRenderMenu() {
  const host = document.getElementById('mfqMenuBoard');
  let html = `<p class="menu-label">Overview</p>`;
  const allActive = dashState.item === '__overview__' ? 'active' : '';
  const allRows = dashFiltered('__overview__', dashState.week);
  const allAvgVal = dashAvg(allRows.map(r => r.score));
  html += `<button class="menu-item ${allActive}" data-item="__overview__">
      <span>All items</span>
      <span class="mi-right"><span class="sc">${allRows.length ? dashFmt1(allAvgVal) : '—'}</span></span>
    </button>`;
  html += `<div class="menu-divider"></div><p class="menu-label">Menu items</p>`;
  if (DASH.itemOrder.length === 0) {
    html += `<p class="menu-label" style="text-transform:none; letter-spacing:0; font-family:var(--font-body); font-size:12.5px; padding:4px 8px;">Add dishes in the Library to see them here.</p>`;
  }
  DASH.itemOrder.forEach(it => {
    const rows = dashFiltered(it, dashState.week);
    const a = dashAvg(rows.map(r => r.score));
    const active = dashState.item === it ? 'active' : '';
    const dotColor = rows.length ? dashScoreColor(a) : '#999';
    html += `<button class="menu-item ${active}" data-item="${escapeHtml(it)}">
        <span style="display:flex;align-items:center;gap:8px;"><span class="dot" style="background:${dotColor}"></span>${escapeHtml(it)}</span>
        <span class="mi-right"><span class="sc">${rows.length ? dashFmt1(a) : '—'}</span></span>
      </button>`;
  });
  host.innerHTML = html;
  host.querySelectorAll('.menu-item').forEach(b => {
    b.addEventListener('click', () => { dashState.item = b.dataset.item; dashRender(); });
  });
}

/* ---------- bar chart builder ---------- */
function dashBarRows(entries, opts) {
  opts = opts || {};
  const max = opts.max || 100;
  const cols = entries.map((e, i) => {
    const pct = Math.max(4, (e.score / max) * 100);
    const color = dashScoreColor(e.score);
    const nameAttr = e.clickable ? `data-goto="${escapeHtml(e.name)}"` : '';
    const rankHtml = opts.showRank ? `<div class="bar-rank ${i === 0 ? 'gold' : ''}">${i === 0 ? '★ BEST' : '#' + (i + 1)}</div>` : '';
    const gradFill = `linear-gradient(180deg, ${color}dd 0%, ${color} 65%, ${color}f2 100%)`;
    return `<div class="bar-col">
      ${rankHtml}
      <div class="bar-score" style="color:${color};">${dashFmt1(e.score)}</div>
      <div class="bar-track"><div class="bar-fill" style="height:${pct}%; background:${gradFill};"></div></div>
      <div class="bar-name" ${nameAttr}>${escapeHtml(e.name)}</div>
      <div class="bar-n">${e.n != null ? 'n=' + e.n : ''}</div>
    </div>`;
  }).join('');
  const gc = dashGridCols(entries.length);
  return `<div class="bars-wrap-inner" style="grid-template-columns:repeat(${gc}, 72px);">${cols}</div>`;
}

/* ---------- defects table ---------- */
function dashDefectsTable(rows, limit) {
  const withDefects = rows.filter(r => r.defects && r.defects.trim()).slice().sort((a, b) => a.score - b.score);
  const top = withDefects.slice(0, limit || 10);
  if (!top.length) return `<p class="empty-note">No flagged defects logged for this selection.</p>`;
  let html = `<table class="defects"><thead><tr><th>Item</th><th>Date</th><th>Score</th><th>Key defects / notes</th></tr></thead><tbody>`;
  top.forEach(r => {
    html += `<tr><td>${escapeHtml(r.item)}</td><td>${r.date}${r.time ? ' · ' + r.time : ''}</td>
      <td><span class="badge ${dashBadgeClass(r.score)}">${dashFmt1(r.score)}</span></td>
      <td>${escapeHtml(r.defects)}</td></tr>`;
  });
  html += `</tbody></table>`;
  return html;
}

/* ---------- KPI row ---------- */
function dashKpiRow(rows, opts) {
  opts = opts || {};
  const scores = rows.map(r => r.score);
  const a = dashAvg(scores);
  const best = rows.length ? rows.reduce((p, c) => c.score > p.score ? c : p) : null;
  const worst = rows.length ? rows.reduce((p, c) => c.score < p.score ? c : p) : null;
  const flagged = rows.filter(r => r.flag && r.flag.trim()).length;
  const cls = a >= 85 ? 'curry' : (a >= 70 ? 'turmeric' : 'chili');
  return `<div class="kpi-row">
    <div class="kpi-card"><p class="kpi-label">Audits logged</p><p class="kpi-value">${rows.length}</p><p class="kpi-sub">${opts.scope || ''}</p></div>
    <div class="kpi-card"><p class="kpi-label">Average score</p><p class="kpi-value ${cls}">${rows.length ? dashFmt1(a) : '—'}</p><p class="kpi-sub">out of 100</p></div>
    <div class="kpi-card"><p class="kpi-label">Best audit</p><p class="kpi-value curry">${best ? dashFmt1(best.score) : '—'}</p><p class="kpi-sub">${best ? (escapeHtml(best.item) + (opts.showItem === false ? '' : ' · ' + best.date)) : ''}</p></div>
    <div class="kpi-card"><p class="kpi-label">Lowest audit</p><p class="kpi-value chili">${worst ? dashFmt1(worst.score) : '—'}</p><p class="kpi-sub">${worst ? (escapeHtml(worst.item) + (opts.showItem === false ? '' : ' · ' + worst.date)) : ''}</p></div>
    <div class="kpi-card"><p class="kpi-label">Flagged criteria</p><p class="kpi-value ${flagged > 0 ? 'chili' : 'curry'}">${flagged}</p><p class="kpi-sub">audits with a below-spec criterion</p></div>
  </div>`;
}

/* ---------- collapsible card ---------- */
function dashCollapsibleCard(opts) {
  const isOpen = dashState[opts.stateKey];
  const label = isOpen ? (opts.openLabel || 'Hide ▲') : (opts.closedLabel || 'Show ▼');
  return `<div class="card">
      <div class="controls-row" style="margin-bottom:${isOpen ? '2px' : '0'};">
        <h3 style="margin:0;">${opts.title}</h3>
        <button class="cmp-toggle ${isOpen ? 'on' : ''}" data-toggle-key="${opts.stateKey}">${label}</button>
      </div>
      ${isOpen ? `<p class="hint">${opts.hint}</p>${opts.bodyHtml}` : ''}
    </div>`;
}
function dashWireCollapsibleToggles() {
  document.querySelectorAll('[data-toggle-key]').forEach(el => {
    el.addEventListener('click', () => { const k = el.dataset.toggleKey; dashState[k] = !dashState[k]; dashRender(); });
  });
}

/* ---------- branch comparison card ---------- */
function dashBcmpEntityRow(name, perBranch, clickable) {
  const nameAttr = clickable ? `data-goto="${escapeHtml(name)}"` : '';
  let bars = '';
  DASH.branchList.forEach(b => {
    const d = perBranch[b.key];
    const has = d && d.n > 0;
    const pct = has ? Math.max(4, (d.score / 100) * 100) : 0;
    const color = DASH.branchColors[b.key] || '#5B7A93';
    bars += `<div class="cmp-bar-col">
        <div class="cmp-bar-score">${has ? dashFmt1(d.score) : '—'}</div>
        <div class="cmp-bar-track"><div class="cmp-bar-fill" style="height:${pct}%; background:${color};"></div></div>
        <div class="cmp-bar-wklabel">${escapeHtml(b.label.slice(0, 3).toUpperCase())}</div>
      </div>`;
  });
  return `<div class="cmp-group"><div class="cmp-group-bars">${bars}</div><div class="cmp-group-name" ${nameAttr}>${escapeHtml(name)}</div></div>`;
}
function dashRenderBranchCompareCard() {
  if (DASH.branchList.length < 2) return '';
  let rowsHtml, gc;
  if (dashState.item === '__overview__') {
    const entries = DASH.itemOrder.map(it => {
      const perBranch = {};
      DASH.branchList.forEach(b => {
        const r = dashFilteredBranch(b.key, it, dashState.week);
        perBranch[b.key] = { score: dashAvg(r.map(x => x.score)), n: r.length };
      });
      const avgAll = dashAvg(DASH.branchList.filter(b => perBranch[b.key].n > 0).map(b => perBranch[b.key].score));
      return { it, perBranch, avgAll };
    }).filter(e => DASH.branchList.some(b => e.perBranch[b.key].n > 0));
    entries.sort((a, b) => b.avgAll - a.avgAll);
    rowsHtml = entries.map(e => dashBcmpEntityRow(e.it, e.perBranch, true)).join('');
    gc = dashGridCols(DASH.itemOrder.length);
  } else {
    const item = dashState.item;
    const perBranch = {};
    DASH.branchList.forEach(b => {
      const r = dashFilteredBranch(b.key, item, dashState.week);
      perBranch[b.key] = { score: dashAvg(r.map(x => x.score)), n: r.length };
    });
    rowsHtml = dashBcmpEntityRow(item, perBranch, false);
    gc = 1;
  }
  const legend = DASH.branchList.map(b => `<span><span class="sw" style="background:${DASH.branchColors[b.key] || '#5B7A93'}"></span>${escapeHtml(b.label)}</span>`).join('');
  const body = `<div class="legend">${legend}</div><div class="cmp-scroll" style="grid-template-columns:repeat(${gc}, 106px); margin-top:12px;">${rowsHtml || '<p class="empty-note">No data.</p>'}</div>`;
  const hint = dashState.item === '__overview__'
    ? `Every menu item's average score across branches for the current week selection. A branch with no audits yet shows —.`
    : `${escapeHtml(dashState.item)}'s average score across branches for the current week selection.`;
  return dashCollapsibleCard({ title: 'Compare branches', hint, bodyHtml: body, stateKey: 'branchCompareOpen', openLabel: 'Hide branch comparison ▲', closedLabel: 'Compare branches side by side ▼' });
}

/* ---------- week comparison card ---------- */
function dashDeltaBadge(w1v, wLastV, hasW1, hasWLast) {
  if (!hasW1 || !hasWLast) return `<span class="cmp-group-delta flat">—</span>`;
  const d = wLastV - w1v;
  if (Math.abs(d) < 0.5) return `<span class="cmp-group-delta flat">FLAT ${dashFmt1(d)}</span>`;
  const cls = d > 0 ? 'up' : 'down';
  const arrow = d > 0 ? '▲' : '▼';
  return `<span class="cmp-group-delta ${cls}">${arrow} ${d > 0 ? '+' : ''}${dashFmt1(d)}</span>`;
}
function dashCmpEntityRow(name, perWeek, clickable, weekNums) {
  const first = weekNums[0], last = weekNums[weekNums.length - 1];
  const hasFirst = perWeek[first] && perWeek[first].n > 0;
  const hasLast = perWeek[last] && perWeek[last].n > 0;
  const nameAttr = clickable ? `data-cgoto="${escapeHtml(name)}"` : '';
  let bars = '';
  weekNums.forEach(w => {
    const d = perWeek[w];
    const has = d && d.n > 0;
    const pct = has ? Math.max(4, (d.score / 100) * 100) : 0;
    bars += `<div class="cmp-bar-col">
        <div class="cmp-bar-score">${has ? dashFmt1(d.score) : '—'}</div>
        <div class="cmp-bar-track"><div class="cmp-bar-fill" style="height:${pct}%; background:${DASH_WEEK_COLORS[w] || '#5B7A93'};"></div></div>
        <div class="cmp-bar-wklabel">WK${w}</div>
      </div>`;
  });
  return `<div class="cmp-group">
      ${dashDeltaBadge(perWeek[first] ? perWeek[first].score : null, perWeek[last] ? perWeek[last].score : null, hasFirst, hasLast)}
      <div class="cmp-group-bars">${bars}</div>
      <div class="cmp-group-name" ${nameAttr}>${escapeHtml(name)}</div>
    </div>`;
}
function dashWireCompareCard() {
  document.querySelectorAll('[data-cgoto]').forEach(el => {
    el.addEventListener('click', () => { dashState.item = el.dataset.cgoto; dashRender(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  });
}
function dashRenderCompareCard() {
  const weekNums = DASH.weekRanges.map(w => w.num);
  if (weekNums.length < 2) return '';
  let inner = '';
  const legend = weekNums.map(w => `<span><span class="sw" style="background:${DASH_WEEK_COLORS[w] || '#5B7A93'}"></span>Week ${w}</span>`).join('');
  if (dashState.item === '__overview__') {
    const rowsHtml = DASH.itemOrder.map(it => {
      const perWeek = {};
      weekNums.forEach(w => { const r = dashFiltered(it, w); perWeek[w] = { score: dashAvg(r.map(x => x.score)), n: r.length }; });
      return { it, perWeek, avgAll: dashAvg(weekNums.filter(w => perWeek[w].n > 0).map(w => perWeek[w].score)) };
    }).filter(e => weekNums.some(w => e.perWeek[w].n > 0))
      .sort((a, b) => b.avgAll - a.avgAll)
      .map(e => dashCmpEntityRow(e.it, e.perWeek, true, weekNums)).join('');
    inner = `<p class="hint">Every menu item's average score across each week, side by side. Click an item name to open its full drill-down. Δ badge compares the latest week vs the first.</p>
      <div class="legend">${legend}</div>
      <div class="cmp-scroll" style="grid-template-columns:repeat(${dashGridCols(DASH.itemOrder.length)}, 106px);">${rowsHtml || '<p class="empty-note">No data.</p>'}</div>`;
  } else {
    const item = dashState.item;
    const perWeek = {};
    weekNums.forEach(w => { const r = dashFiltered(item, w); perWeek[w] = { score: dashAvg(r.map(x => x.score)), n: r.length }; });
    inner = `<p class="hint">${escapeHtml(item)}'s average score across each week. Δ badge compares the latest week vs the first.</p>
      <div class="legend">${legend}</div>
      <div class="cmp-scroll" style="grid-template-columns:repeat(1, 106px);">${dashCmpEntityRow(item, perWeek, false, weekNums)}</div>`;
  }
  return `<div class="card"><h3 style="margin:0 0 2px;">Compare weeks</h3>${inner}</div>`;
}

/* ---------- main dashboard render ---------- */
function dashRender(snapshot) {
  DASH = snapshot || dashBuildData();
  dashRenderBranchTabs();
  dashRenderWeekTabs();
  dashRenderMenu();
  document.getElementById('mfqLhTotal').textContent = dashGetPool(dashState.branch).length;

  const panel = document.getElementById('mfqPanel');
  const weekLabel = dashState.week === '__all__' ? ('Overview — ' + (DASH.weekRanges.length > 1 ? `All ${DASH.weekRanges.length} Weeks` : 'All Audits')) : ('Week ' + dashState.week);
  const branchLabel = dashState.branch === '__all_branches__' ? 'All Branches' : ((DASH.branchList.find(b => b.key === dashState.branch) || {}).label || 'Branch');

  if (dashGetPool(dashState.branch).length === 0) {
    panel.innerHTML = `<div class="card">
        <h3>${escapeHtml(branchLabel)}</h3>
        <p class="hint" style="margin-bottom:0;">No audits logged for ${escapeHtml(branchLabel)} yet. Run an audit from the Run Audit tab and this view fills in automatically — item breakdowns, week comparisons, and flagged-defect tracking.</p>
      </div>`;
    return;
  }

  if (dashState.item === '__overview__') {
    const rows = dashFiltered('__overview__', dashState.week);
    let bodyHtml = `<div class="controls-row"><h3 class="view-title">All items <span class="tag">${weekLabel}</span></h3></div>`;
    bodyHtml += dashKpiRow(rows, { scope: dashState.week === '__all__' ? 'All weeks combined' : ('Week ' + dashState.week + ' only') });

    const perItem = DASH.itemOrder.map(it => {
      const r = dashFiltered(it, dashState.week);
      return { name: it, score: dashAvg(r.map(x => x.score)), n: r.length, clickable: true };
    }).filter(e => e.n > 0).sort((a, b) => b.score - a.score);

    bodyHtml += dashCollapsibleCard({
      title: `Average score by item ${dashState.week === '__all__' ? '' : '— Week ' + dashState.week}`,
      hint: `${dashState.week === '__all__' ? 'Ranked highest to lowest, all weeks combined.' : 'Ranked highest to lowest for Week ' + dashState.week + ' only.'} Click an item name to drill in.`,
      bodyHtml: `<div class="avg-axis-note"><span class="dot" style="background:${dashScoreColor(90)}"></span>≥85 on track<span class="dot" style="background:${dashScoreColor(75)}"></span>70–84<span class="dot" style="background:${dashScoreColor(50)}"></span>&lt;70</div><div class="bars-wrap">${perItem.length ? dashBarRows(perItem, { showRank: true }) : '<p class="empty-note">No audited items in this selection yet.</p>'}</div>`,
      stateKey: 'avgOpen', openLabel: 'Hide chart ▲', closedLabel: 'Show average score chart ▼'
    });

    bodyHtml += dashRenderCompareCard();
    bodyHtml += dashRenderBranchCompareCard();

    bodyHtml += `<div class="card">
        <h3>Lowest-scoring audits ${dashState.week === '__all__' ? '(all weeks)' : '(Week ' + dashState.week + ')'}</h3>
        <p class="hint">The 10 lowest-scoring audits in this selection, with flagged criteria.</p>
        ${dashDefectsTable(rows, 10)}
      </div>`;

    panel.innerHTML = bodyHtml;
    panel.querySelectorAll('[data-goto]').forEach(el => {
      el.addEventListener('click', () => { dashState.item = el.dataset.goto; dashRender(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
    dashWireCompareCard();
    dashWireCollapsibleToggles();

  } else {
    const item = dashState.item;
    const rows = dashFiltered(item, dashState.week);
    let bodyHtml = `<div class="controls-row"><h3 class="view-title">${escapeHtml(item)} <span class="tag">${weekLabel}</span></h3></div>`;
    bodyHtml += dashKpiRow(rows, { scope: dashState.week === '__all__' ? 'All weeks combined' : ('Week ' + dashState.week + ' only'), showItem: false });

    if (dashState.week !== '__all__') {
      const dayMap = {};
      rows.forEach(r => { (dayMap[r.date] = dayMap[r.date] || []).push(r.score); });
      const dayEntries = Object.keys(dayMap).map(d => ({ name: d, score: dashAvg(dayMap[d]), n: dayMap[d].length }));
      bodyHtml += dashCollapsibleCard({
        title: `Score by audit date — ${escapeHtml(item)}, Week ${dashState.week}`,
        hint: `Average score for each date this item was audited during the selected week.`,
        bodyHtml: `<div class="bars-wrap">${dayEntries.length ? dashBarRows(dayEntries) : '<p class="empty-note">No audits logged for this item in this week.</p>'}</div>`,
        stateKey: 'dateOpen', openLabel: 'Hide chart ▲', closedLabel: 'Show score-by-date chart ▼'
      });
    }

    bodyHtml += dashRenderCompareCard();
    bodyHtml += dashRenderBranchCompareCard();

    bodyHtml += `<div class="card">
        <h3>Flagged defects &amp; notes</h3>
        <p class="hint">Lowest-scoring audits for ${escapeHtml(item)} in this selection.</p>
        ${dashDefectsTable(rows, 12)}
      </div>`;

    panel.innerHTML = bodyHtml;
    dashWireCompareCard();
    dashWireCollapsibleToggles();
  }
}


/* ══════════════════════════════════════════════════════════════
   STANDALONE DASHBOARD EXPORT — bakes the current data into a
   fully self-contained HTML file, just like the reference console.
   ══════════════════════════════════════════════════════════════ */
