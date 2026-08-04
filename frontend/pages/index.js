import Head from 'next/head';
import Script from 'next/script';

// The API base URL is baked in at build time from NEXT_PUBLIC_API_URL (set in Vercel's
// project settings, or .env.local for local dev) — see README.md.
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

const BODY_HTML = `<div class="auth-screen" data-gate="login">
  <button class="theme-toggle-btn theme-toggle-floating" data-action="toggle-theme" id="theme-toggle-btn-login">
    <span id="theme-toggle-icon-login">🌙</span><span id="theme-toggle-label-login">Dark mode</span>
  </button>
  <form class="auth-card" id="login-form">
    <div class="logo-mark" style="justify-content:center; margin-bottom:4px;">
      <div class="logo-icon">FA</div>
      <div class="logo-name">Food Audit</div>
    </div>
    <div class="auth-sub">Sign in to your team account</div>

    <label>Email</label>
    <input type="text" id="login-email" placeholder="you@restaurant.com" required>
    <label>Password</label>
    <input type="password" id="login-password" placeholder="••••••••" required>

    <button type="submit" class="btn btn-primary" style="width:100%; justify-content:center; margin-top:8px;">Sign In</button>
    <div class="auth-switch"><button type="button" data-action="toggle-forgot-password">Forgot your password?</button></div>

    <div class="forgot-password-panel hidden" id="forgot-password-panel">
      <label>Your email</label>
      <input type="text" id="forgot-password-email" placeholder="you@restaurant.com">
      <button type="button" class="btn btn-outline" style="width:100%; justify-content:center; margin-top:10px;" data-action="request-password-reset">Notify Admin</button>
      <div class="input-hint" style="text-align:center; margin-top:8px;">This tells the admin you need a password reset — they'll set a new one for you from the Accounts tab.</div>
    </div>
  </form>
</div>

<!-- ══════════════════ APP SHELL ══════════════════ -->
<div class="app" data-gate="app">

  <div class="mobile-bar">
    <button class="hamburger" data-action="toggle-sidebar">
      <span></span><span></span><span></span>
    </button>
    <div class="mobile-bar-logo"><div class="logo-icon">FA</div><span>Food Audit</span></div>
  </div>

  <aside class="sidebar">
    <div class="sidebar-logo">
      <div class="logo-mark"><div class="logo-icon">FA</div><div class="logo-name">Food Audit</div></div>
      <div class="logo-sub">AI-Powered Auditing</div>
    </div>

    <div class="location-picker">
      <div class="location-picker-label">Auditing for</div>
      <select id="picker-restaurant" data-action="picker-restaurant"></select>
      <select id="picker-branch" style="margin-top:8px;" data-action="picker-branch"></select>
      <div class="location-picker-hint" id="picker-hint"></div>
    </div>

    <nav class="nav">
      <button class="nav-item" data-view="library" data-action="show-view"><span class="nav-icon">⬡</span>Dish Library</button>
      <button class="nav-item active" data-view="audit" data-action="show-view"><span class="nav-icon">◎</span>Run Audit</button>
      <button class="nav-item" data-view="history" data-action="show-view"><span class="nav-icon">◫</span>History</button>
      <button class="nav-item" data-view="analytics" data-action="show-view"><span class="nav-icon">◈</span>Analytics</button>
      <button class="nav-item" data-view="locations" data-action="show-view"><span class="nav-icon">⌂</span>Restaurants & Branches</button>
      <button class="nav-item" data-view="accounts" data-action="show-view"><span class="nav-icon">☺</span>Accounts</button>
    </nav>

    <div class="sidebar-footer">
      <button class="theme-toggle-btn" data-action="toggle-theme" id="theme-toggle-btn">
        <span id="theme-toggle-icon">🌙</span><span id="theme-toggle-label">Dark mode</span>
      </button>
      <div class="sidebar-user-name" id="user-name"></div>
      <div class="sidebar-user-email" id="user-email"></div>
      <button class="sidebar-logout" data-action="back-to-login">Sign Out</button>
      <div style="margin-top:10px;">Self-learning vision engine · <span id="engine-samples">0</span> learned photos</div>
    </div>
  </aside>

  <div class="main">

    <!-- ── AUDIT VIEW ── -->
    <div class="view-pane active" id="view-audit">
      <div class="topbar">
        <div class="topbar-inner">
          <div>
            <div class="page-title">Run Audit</div>
            <div class="page-sub">Upload plate photos — an in-browser vision engine identifies the dish and scores it.</div>
          </div>
        </div>
        <div style="height:20px;"></div>
      </div>
      <div class="content">
        <div id="audit-location-warning" class="location-warning hidden">Select a restaurant and branch in the sidebar before running an audit.</div>
        <div id="audit-location-chip" class="location-chip hidden"></div>

        <div class="card">
          <div class="card-title">Upload Photos</div>
          <div class="capture-row">
            <div class="dropzone" id="audit-dropzone" style="flex:1;">
              <div class="drop-icon">📸</div>
              <div class="drop-title">Drop plate photos here</div>
              <div class="drop-hint">or click to browse · JPG/PNG · multiple allowed</div>
            </div>
          </div>
          <input type="file" id="audit-file-input" accept="image/*" multiple style="display:none;">
          <div class="input-hint">This preview reads real pixel data from your photo (a color/texture histogram) and compares it to each dish's learned profile with cosine similarity — a simplified stand-in for the real backend's MobileNet fingerprinting, but genuinely computed from your image, not scripted.</div>
          <div class="photo-queue" id="audit-queue"></div>
        </div>

        <div id="audit-results"></div>
      </div>
    </div>

    <!-- ── LIBRARY VIEW ── -->
    <div class="view-pane" id="view-library">
      <div class="topbar">
        <div class="topbar-inner">
          <div><div class="page-title">Dish Library</div><div class="page-sub">Define each dish once — prompt and reference image.</div></div>
        </div>
        <div style="height:20px;"></div>
      </div>
      <div class="content">
        <div class="card">
          <div class="card-title" id="dish-form-title">New Dish</div>
          <label>Dish name</label>
          <input type="text" id="dish-name" placeholder="e.g. Grilled Salmon with Dill Cream">
          <label>Marking prompt <span style="color:var(--accent); font-weight:400; text-transform:none; letter-spacing:0;">— highest priority</span></label>
          <textarea id="dish-prompt" rows="5" placeholder="Score out of 100 across:&#10;Portion size (20 pts)&#10;Plating &amp; garnish (20 pts)&#10;Protein doneness (25 pts)&#10;Sauce coverage (15 pts)&#10;Plate rim cleanliness (20 pts)"></textarea>
          <div class="input-hint">Name each criterion with its point value, e.g. "Plating (20 pts)". The scoring engine reads these lines directly and parses them live as you type below.</div>
          <div id="dish-criteria-preview" style="margin-top:8px;"></div>

          <label>Reference photo <span style="color:var(--fail); font-weight:400; text-transform:none; letter-spacing:0;">— required, this is what the dish is learned from</span></label>
          <div class="dropzone" id="dish-dropzone">
            <div id="dish-dropzone-inner">
              <div class="drop-icon">📸</div>
              <div class="drop-title">Drop the gold-standard photo here</div>
              <div class="drop-hint">or click to browse · JPG/PNG</div>
            </div>
          </div>
          <input type="file" id="dish-file-input" accept="image/*" style="display:none;">

          <div class="toolbar">
            <button class="btn btn-ghost hidden" id="dish-cancel-btn" data-action="cancel-dish-edit">Cancel</button>
            <button class="btn btn-primary" id="dish-save-btn" data-action="save-dish">Save Dish</button>
          </div>
        </div>

        <div class="card-title" style="margin-top:28px; margin-bottom:14px; font-size:11px;" id="dish-count-title">Saved Dishes · 0</div>
        <div class="dish-grid" id="dish-grid"></div>
      </div>
    </div>

    <!-- ── HISTORY VIEW ── -->
    <div class="view-pane" id="view-history">
      <div class="topbar">
        <div class="topbar-inner">
          <div><div class="page-title">History</div><div class="page-sub">Every saved audit, filterable by location, dish, and verdict.</div></div>
        </div>
        <div style="height:20px;"></div>
      </div>
      <div class="content">
        <div class="history-filters">
          <select id="hist-filter-restaurant" data-action="history-filter"><option value="">All restaurants</option></select>
          <select id="hist-filter-branch" data-action="history-filter"><option value="">All branches</option></select>
          <select id="hist-filter-dish" data-action="history-filter"><option value="">All dishes</option></select>
          <select id="hist-filter-verdict" data-action="history-filter">
            <option value="">All verdicts</option>
            <option value="Pass">Pass</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Fail">Fail</option>
          </select>
          <div class="history-export">
            <button class="btn btn-outline btn-sm" data-action="export-csv">Export CSV</button>
          </div>
        </div>
        <div id="history-list"></div>
      </div>
    </div>

    <!-- ── ANALYTICS VIEW (MFQIS-style console) ── -->
    <div class="view-pane" id="view-analytics">
      <div class="mfqis-dash">
        <div class="wrap">
          <div class="letterhead">
            <div>
              <p class="lh-eyebrow">Multi-Item Weekly Audit Console</p>
              <h1 class="lh-title">Food Audit — Weekly Audit Console</h1>
              <div class="lh-sub" id="mfqLhSub">—</div>
            </div>
            <div class="lh-right">
              <div class="branchtabs" id="mfqBranchTabs"></div>
              <button class="lh-download-btn" data-action="download-dashboard">⬇ Download Dashboard</button>
              Audits logged<b id="mfqLhTotal">—</b>
            </div>
          </div>
          <div class="weektabs" id="mfqWeekTabs"></div>
          <div class="board">
            <div class="menu-board" id="mfqMenuBoard"></div>
            <div class="panel" id="mfqPanel"></div>
          </div>
          <div class="foot">Generated live from audits saved in this preview.</div>
        </div>
      </div>
    </div>

    <!-- ── LOCATIONS VIEW ── -->
    <div class="view-pane" id="view-locations">
      <div class="topbar">
        <div class="topbar-inner">
          <div><div class="page-title">Restaurants & Branches</div><div class="page-sub">Manage every location audits can be tagged to.</div></div>
        </div>
        <div style="height:20px;"></div>
      </div>
      <div class="content">
        <div class="card">
          <div class="card-title">Add Restaurant</div>
          <div class="row">
            <input type="text" id="new-restaurant-name" placeholder="Restaurant / group name">
            <div></div>
          </div>
          <div class="toolbar"><button class="btn btn-primary" data-action="add-restaurant">Add Restaurant</button></div>
        </div>
        <div id="locations-list"></div>
      </div>
    </div>

    <!-- ── ACCOUNTS VIEW (admin only) ── -->
    <div class="view-pane" id="view-accounts">
      <div class="topbar">
        <div class="topbar-inner">
          <div><div class="page-title">Accounts</div><div class="page-sub">Only the admin account can create new accounts. New accounts can only run audits.</div></div>
        </div>
        <div style="height:20px;"></div>
      </div>
      <div class="content">
        <div class="card">
          <div class="card-title">Create Account</div>
          <label>Name</label>
          <input type="text" id="new-account-name" placeholder="Full name">
          <label>Email</label>
          <input type="text" id="new-account-email" placeholder="name@restaurant.com">
          <label>Password</label>
          <input type="password" id="new-account-password" placeholder="At least 4 characters">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; text-transform:none; letter-spacing:0; font-weight:500; color:var(--text-secondary); margin-top:14px;">
            <input type="checkbox" id="new-account-is-admin" data-action="toggle-admin-pin-field" style="width:auto;">
            Create as admin account (requires PIN)
          </label>
          <div id="new-account-pin-wrap" class="hidden" style="margin-top:10px;">
            <label>Admin PIN</label>
            <input type="password" id="new-account-pin" placeholder="Enter admin PIN" inputmode="numeric">
          </div>
          <div class="input-hint" id="new-account-hint">This account will only be able to see and use Run Audit — no Library, History, Analytics, Restaurants & Branches, or Accounts access.</div>
          <div class="toolbar"><button class="btn btn-primary" data-action="add-account">Create Account</button></div>
        </div>
        <div class="card">
          <div class="card-title">Change Admin PIN</div>
          <div class="input-hint" style="margin-top:0; margin-bottom:14px;">This PIN is required whenever anyone creates a new admin account. Default is <b>0000</b>.</div>
          <label>Current PIN</label>
          <input type="password" id="change-pin-current" placeholder="Current PIN" inputmode="numeric">
          <label>New PIN</label>
          <input type="password" id="change-pin-new" placeholder="At least 4 characters" inputmode="numeric">
          <div class="toolbar"><button class="btn btn-outline" data-action="change-admin-pin">Change PIN</button></div>
        </div>
        <div id="accounts-list"></div>
      </div>
    </div>

  </div>

  <div class="toast" id="toast"></div>
</div>`;

export default function Home() {
  return (
    <>
      <Head>
        <title>Food Audit</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <link rel="stylesheet" href="/css/styles.css" />
      </Head>
      <div dangerouslySetInnerHTML={{ __html: BODY_HTML }} />
      <Script id="api-base-url" strategy="beforeInteractive">
        {`window.API_BASE_URL = ${JSON.stringify(API_BASE_URL)};`}
      </Script>
      <Script src="/js/api.js" strategy="beforeInteractive" />
      <Script src="/js/app.js" strategy="afterInteractive" />
    </>
  );
}
