# MobiPOS deployment (v5.0, Supabase PostgreSQL)

Single shop, one Node app, one database. The same code runs on Vercel (serverless, `api/index.js`) or Render/VPS (`server.js`). State lives only in Supabase, so instances are interchangeable. Details: `SUPABASE.md`.

## Vercel
1. Import the repo. Framework preset **Other**; no build/output settings needed (`vercel.json` routes every request to `api/index.js` and bundles `public/` and `src/`, `migrations/`).
2. Environment variables (Production + Preview): `DATABASE_URL` (transaction pooler :6543), `JWT_SECRET` (>= 32 random chars), and for the first start `ADMIN_USER`, `ADMIN_PASS`, `OWNER_USER`, `OWNER_PASS`, `BUSINESS`.
3. Run migrations once from any machine: `DIRECT_URL='<session pooler :5432 url>' npm run migrate`.
4. Deploy. Check `https://<app>/healthz` -> `{"ok":true,"db":"postgres"}`, then sign in.

If the schema is missing the app answers 503 "Database is not available" and logs `Database schema is missing. Run: npm run migrate` (no secrets are logged).

## Render
`render.yaml` is included: it runs `npm run build && npm run migrate` at build time. Enter `DATABASE_URL` and `DIRECT_URL` in the dashboard; `JWT_SECRET` is generated.

## Local
```
cp .env.example .env   # fill in, never commit
npm ci && npm run migrate && npm start
```
`AUTO_MIGRATE=1` makes the app apply migrations at start-up (development only).

## Operations
- Roll a release back by redeploying the previous Vercel deployment; migrations are additive.
- Rotating `JWT_SECRET` signs everyone out (by design).
- Backups: Supabase backups/PITR are the restore path; `/api/backup` (owner/admin) is a convenience JSON export without password hashes.
- Not tested by me: live Supabase connectivity, real printers, real phones.
