# Supabase PostgreSQL (v5.0)

MobiPOS now stores **everything** in PostgreSQL: users, password hashes, branches, stock, sales, the journal, audit, settings, login throttling. Nothing is kept on the server's disk, so any number of Vercel/Render instances share one state.

## Connections
| Variable | Used by | Supabase string |
|---|---|---|
| `DATABASE_URL` | the running app (Vercel functions) | **Transaction pooler**, port **6543**, `?pgbouncer=true` |
| `DIRECT_URL` | `npm run migrate` only | **Session pooler** (or direct), port **5432** |
| `JWT_SECRET` | every instance, identical | `openssl rand -hex 32` (>= 32 chars) |

The code is written for transaction pooling: parameterised statements only, no session state, one transaction per write request (`BEGIN … COMMIT`, a transaction-scoped advisory lock serialises writers like SQLite did, role guards use `set_config(…, true)`). `pgbouncer=true` is stripped before the URL reaches `pg`. SSL is on for non-local hosts. Pool size is 3 per Vercel instance (`PG_POOL_MAX` to change).

## One-time setup
1. Supabase → Project Settings → Database → copy both connection strings; put your password in them yourself.
2. Locally (or in CI): `DIRECT_URL='…:5432/postgres' npm run migrate` — applies `migrations/001_init.sql` (22 tables, indexes, constraints, append-only triggers). Re-running is safe (`schema_migrations` table). On Render the build command already runs it.
3. Vercel → Project → Settings → Environment Variables (Production, Preview): `DATABASE_URL`, `JWT_SECRET`, and for the first start `ADMIN_USER`, `ADMIN_PASS`, optionally `OWNER_USER`, `OWNER_PASS`, `BUSINESS`, `BRANCH_NAME`. Redeploy.
4. First request creates those accounts **once** (only while the users table is empty; concurrent cold starts cannot duplicate them). Both accounts must change their password at first sign-in. After that you may delete `ADMIN_PASS`/`OWNER_PASS` from Vercel.

Never paste the database password into chat, code or git. `.env` is git-ignored.

## Why logins no longer drop
Previously each Vercel instance had its own `/tmp` SQLite file, its own random JWT key and its own random user ids, so a token issued by instance A was rejected by instance B (intermittent 401, then the app logged you out). Now the key is the shared `JWT_SECRET`, user ids live in the shared database, and every request re-reads the user (role, active flag, token version) from it. Wrong/expired tokens still return 401; permissions are unchanged.

## Differences you should know
- **Backups:** `/api/backup` is now a JSON export (password hashes excluded). The real restore path is Supabase's own backups/PITR. A JSON export is not a point-in-time restore.
- **Rate limiter** (per-IP request counter) is in memory per instance; **login lock-out** is in the database (shared).
- The multi-customer vendor platform (`legacy-sqlite/`) is **not ported**; this release is single shop.
- Row-level security is not enabled: the app connects as the database owner and enforces scope in code, as before. Do not expose the tables through Supabase's public API; keep RLS enabled with no policies on them if you want that blocked (`ALTER TABLE … ENABLE ROW LEVEL SECURITY`).

## Testing
`TEST_DATABASE_URL=postgresql://…/mobipos_test npm test` — every test file creates its own schema in that database. Verified here against PostgreSQL 16. Live Supabase could not be reached from the build sandbox, so the first real-Supabase check is `npm run migrate` then `/healthz` on your deployment.
