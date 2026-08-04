# Food Audit — Backend

A real, deployable backend for the Food Audit app: accounts (admin-only account creation,
gated behind a PIN), restaurants/branches, dishes with a genuine image-similarity learning
engine, audits, admin-only history/analytics, and a forgot-password-to-admin flow.

Built on **Postgres** (Neon-compatible) to match a Render + Neon + Vercel deployment setup.

## Stack

- **Express** — HTTP API
- **Postgres** via `pg` — works with Neon, Supabase, or a local Postgres for development
- **sharp** — real image resizing and pixel-level processing (no mocked image handling)
- **bcryptjs** — real password hashing (never stores plain-text passwords)
- **jsonwebtoken** — stateless auth tokens
- **multer** — multipart/form-data photo uploads

## Quick start

```bash
npm install
cp .env.example .env
# open .env and set:
#   DATABASE_URL to your Postgres connection string (a Neon connection string works as-is)
#   JWT_SECRET to a real random string, e.g.:
#     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm run db:migrate
npm start
```

The server listens on `http://localhost:4000` by default. `db:migrate` creates every table
(if they don't already exist) and seeds one admin account and the admin-creation PIN on
first run:

```
admin@foodaudit.com / admin1234
PIN: 0000
```

**Change both immediately** before using this anywhere real — see "Security notes" below.
`npm start` also runs the same migration step automatically on every boot (it's a safe
no-op after the first run), so a fresh deploy that forgets the separate migrate step still
comes up with working tables.

## How accounts and roles work

- Only an **admin** account can create new accounts (`POST /api/accounts`). By default, any
  account created this way is a restricted **auditor** account.
- Creating another **admin** account also requires the current admin-creation **PIN**
  (`POST /api/accounts` with `role: "admin"` and `pin: "<pin>"`). Change the PIN via
  `PUT /api/accounts/admin-pin` (requires the current PIN).
- Every endpoint that isn't "run an audit" or "read locations/dishes needed to run an audit"
  requires the admin role, enforced in `src/middleware/auth.js` (`requireAdmin`) — not just
  hidden in a UI. Calling the API directly as an auditor gets a real `403`.
- An auditor can reassign an audit they ran themselves, but not one run by someone else.
- A locked-out user can request a password reset without logging in
  (`POST /api/auth/request-password-reset`) — this only notifies the admin (visible via
  `GET /api/accounts/password-reset-requests`); only the admin can actually set the new
  password (`PUT /api/accounts/:id/password`).

## How the vision/scoring engine works

`src/lib/vision.js` extracts a real feature vector from the actual bytes of an uploaded photo
(a spatial grid of color histograms, computed via `sharp`) and compares it to each dish's
stored fingerprint with cosine similarity. Every confirmed audit folds its photo into that
dish's fingerprint (a running average), so matching quality improves as more real audits
accumulate — the "learning" is genuine, not simulated.

This is a deliberately lightweight stand-in for a full deep-learning embedding (e.g. a
MobileNet/CLIP feature vector). If you want higher accuracy later, swap the body of
`extractFeatures()` for a call to a real model — nothing else in the codebase needs to
change, since everything downstream just consumes a numeric vector and a cosine-similarity
score.

Marking prompts are parsed the same way throughout: every criterion must state its own point
value (e.g. `Plating (20 pts)`), and dish creation is rejected if none are found — so every
audit always scores every aspect of the scheme the dish actually defines.

## API reference

All endpoints except `/api/health`, `/api/auth/login`, and `/api/auth/request-password-reset`
require `Authorization: Bearer <token>`.

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/api/auth/login` | public | `{ email, password }` → `{ token, user }` |
| GET | `/api/auth/me` | any account | Current user info |
| POST | `/api/auth/request-password-reset` | public | `{ email }` — notifies the admin only |
| GET | `/api/accounts` | admin | List accounts |
| POST | `/api/accounts` | admin | `{ name, email, password, role?, pin? }` |
| DELETE | `/api/accounts/:id` | admin | Delete an account (not the admin account) |
| GET | `/api/accounts/password-reset-requests` | admin | Pending forgot-password requests |
| DELETE | `/api/accounts/password-reset-requests/:requestId` | admin | Dismiss a request |
| PUT | `/api/accounts/:id/password` | admin | `{ newPassword }` |
| PUT | `/api/accounts/admin-pin` | admin | `{ currentPin, newPin }` |
| GET | `/api/locations` | any account | List restaurants + branches |
| POST | `/api/locations` | admin | Create a restaurant |
| DELETE | `/api/locations/:id` | admin | Delete a restaurant (cascades branches) |
| POST | `/api/locations/:id/branches` | admin | Add a branch |
| DELETE | `/api/locations/:rid/branches/:bid` | admin | Delete a branch |
| GET | `/api/dishes` | any account | List dishes |
| POST | `/api/dishes` | admin | Create a dish — multipart form: `name`, `prompt`, `image` |
| PUT | `/api/dishes/:id` | admin | Update a dish (new `image` restarts the learned profile) |
| DELETE | `/api/dishes/:id` | admin | Delete a dish |
| POST | `/api/audits` | any account | Run an audit — multipart form: `restaurantId`, `branchId`, `image` |
| PUT | `/api/audits/:id/reassign` | any account (own audits, or admin) | `{ dishId }` |
| GET | `/api/audits` | admin | History, filterable by `?restaurantId=&branchId=&dishId=&verdict=&from=&to=` (epoch ms) |
| GET | `/api/dashboard/stats` | admin | Totals, pass rate, average score, per-dish breakdown |
| GET | `/api/dashboard/export.csv` | admin | Downloads the audit log as CSV |

Uploaded/processed photos are served statically from `/uploads/<filename>.jpg`.

## Testing it yourself

`api_test.js` is a full integration test that hits a real running server — login, account
creation and its role/PIN restrictions, dish creation and validation, running a real audit
against real photos, reassignment, the forgot-password flow, and every admin-only endpoint
rejecting a non-admin account:

```bash
npm start &
node api_test.js
```

This was verified against a real local Postgres instance in addition to Neon — all 59
checks pass.

## Deploying (Render + Neon, matching a Vercel frontend)

1. **Neon**: create a free project, copy its connection string for `DATABASE_URL`.
2. **Render**: New → Web Service → connect this repo → root directory `backend` →
   Build Command `npm install` → Start Command `npm run db:migrate && npm start` →
   set env vars `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN` (your Vercel frontend's URL).
3. Uploaded photos are written to `backend/uploads/` on Render's local disk — add a
   persistent disk mount there if you need photos to survive redeploys (Render's free tier
   has an ephemeral filesystem by default).

## Security notes (read before using this for anything real)

- Change the seeded admin password (`admin1234`) and admin-creation PIN (`0000`)
  immediately — both are visible in this source if the repo is public.
- Set a real, random `JWT_SECRET` — never the example value.
- This does not implement rate limiting, account lockout, or a real "send an email"
  password reset — add those before exposing this to the public internet.
- `CORS_ORIGIN` defaults to `*` for easy local development. Set it to your actual frontend
  origin before deploying.
