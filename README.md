# Food Audit

```
food-audit/
├── backend/    → Node/Express + Postgres API (real image-similarity engine, auth, roles)
└── frontend/   → Next.js app (matches an existing Vercel + NEXT_PUBLIC_API_URL setup)
```

Each half has its own README with full details. Quick start for both together:

## 1. Backend

```bash
cd backend
npm install
cp .env.example .env
# edit .env: DATABASE_URL (a Neon connection string works as-is) and JWT_SECRET
npm run db:migrate
npm start
# → http://localhost:4000
```

Seeded login: `admin@foodaudit.com` / `admin1234`. Admin-creation PIN: `0000`.
Change both before using this anywhere real.

## 2. Frontend

```bash
cd frontend
cp .env.local.example .env.local
npm install
npm run dev
# → http://localhost:3000
```

## Deploying (matches a Render + Neon + Vercel setup)

- **Database**: Neon (or any Postgres) — `DATABASE_URL` in the backend's `.env`
- **Backend**: Render — root directory `backend`, build `npm install`, start
  `npm run db:migrate && npm start`, env vars `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`
- **Frontend**: Vercel — root directory `frontend`, env var `NEXT_PUBLIC_API_URL` set to
  the deployed backend's URL

See `backend/README.md` and `frontend/README.md` for full detail on each step.

## Security before going live

- Change the seeded admin password (`admin1234`) and admin-creation PIN (`0000`) — both
  are visible in this source if the repo is public.
- Set a real, random `JWT_SECRET` — never the example value.
