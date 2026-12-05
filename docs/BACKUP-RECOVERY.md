# Backup and recovery (v5.0)

Data lives in Supabase PostgreSQL. Use Supabase's backups / point-in-time recovery (Project -> Database -> Backups) to restore.

`GET /api/backup` (owner/admin) downloads a JSON export of every table, excluding password hashes. It is for archiving and auditing; it is **not** a restore file. Do not store it unprotected: it contains business records.

Before risky changes: take a Supabase backup, run `npm run migrate` on a copy first.
