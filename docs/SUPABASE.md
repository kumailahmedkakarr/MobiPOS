# Supabase / PostgreSQL: assessment (not migrated)

You asked not to replace the database without checking the implementation first. The check:

- All data access is **synchronous** `node:sqlite` (`db.prepare(...).get/all/run`) inside Express handlers; transactions use `BEGIN IMMEDIATE` and a `ctx` table + triggers (role-based guards on branches, append-only journal/audit).
- Postgres drivers are **asynchronous**. Moving to Supabase means rewriting every query call site, every transaction wrapper, every trigger (SQLite trigger syntax differs), the `VACUUM INTO` backup, the in-memory test harness, and re-proving the money/journal invariants. That is a port, not a configuration change, and it is the wrong thing to do blind.
- SQLite has **no row-level security**; scope checks are in application code. Supabase would allow RLS, but only after the port.

**Decision:** keep SQLite on a persistent Render disk (daily automatic backups + manual downloads). It is a good fit for one shop. 

**If you later need Postgres** (several concurrent servers, managed backups, reporting from outside): (1) introduce a small data-access layer (`one/q/run/txn` already centralise most calls), (2) port the schema in `src/schema.js` + the `addCol` migrations, (3) run the existing 68-test suite against Postgres, (4) migrate data with a one-off export/import script and reconcile totals (sales, journal debits = credits, stock) before switching. Budget this as a separate project. Never point a live shop at a half-ported database.
