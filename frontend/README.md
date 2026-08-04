# Food Audit — Frontend (Next.js)

A real Next.js app, matching your existing Vercel deployment setup (`NEXT_PUBLIC_API_URL`
env var, `frontend/` as the Vercel project root). It talks to the
[food-audit-backend](../backend) API over HTTP — nothing runs client-side except the UI.

## Why it's built this way

The actual interface — login, dishes, audits, accounts, the Analytics dashboard — is plain
HTML/CSS/JS living in `public/`, loaded by a single Next.js page (`pages/index.js`) via
`next/script`. This isn't a from-scratch React rewrite: it's the same interface, already
tested end-to-end against the real backend, wrapped in just enough Next.js to (a) build
and deploy correctly on Vercel and (b) read `NEXT_PUBLIC_API_URL` at build time the same
way your existing Vercel project expects. If you want it rebuilt as idiomatic React
components later, that's a separate, larger project — say so and we can start on it.

## Running it locally

1. Get the backend running first (see `../backend/README.md`) — by default at `http://localhost:4000`.
2. Copy the env file and install:
   ```bash
   cd frontend
   cp .env.local.example .env.local
   npm install
   npm run dev
   ```
3. Open `http://localhost:3000`.
4. Log in with the backend's seeded admin account: `admin@foodaudit.com` / `admin1234`.

## Deploying to Vercel

1. Import this repo in Vercel, set **Root Directory** to `frontend`
2. Add environment variable `NEXT_PUBLIC_API_URL` = your deployed backend's URL (e.g.
   `https://food-audit-api.onrender.com`)
3. Deploy
4. Go back to the backend's environment variables and set `CORS_ORIGIN` to this Vercel
   deployment's real URL

## What's real vs. simplified

Same as the backend's own notes: real JWT auth (stored in `localStorage`, sent as
`Authorization: Bearer`), real photo uploads processed by the backend's vision engine, and
role restriction enforced server-side (an auditor account gets a real `403` from the API
regardless of what this UI shows).
