# Backup and recovery

**Automatic:** the server copies every shop database to `<DATA_DIR>/backups/<code>/` every `BACKUP_EVERY_HOURS` (default 24). These live on the *same disk* as the data: they protect against mistakes, not against losing the disk.
**Manual (do this weekly and before updates):** Settings → *Backup & sync* → download backup (a consistent `.db` copy). Store it off the server (another drive/cloud folder you control). Render also offers disk snapshots; enable them.

**Restore:**
1. Stop the service (Render: suspend, or open the Shell and stop writes).
2. Copy the backup file over `<DATA_DIR>/mobipos.db` (single shop) — delete `mobipos.db-wal` and `mobipos.db-shm` if they exist.
3. Start the service. Open `/healthz`, sign in, check the latest sale and the ledger.
4. Devices still holding unsynced offline sales will upload them on next connection. Their keys are unique, so nothing is duplicated; sales already in the restored file are recognised as duplicates, and sales made after the backup but before the failure that are missing from the file will **not** reappear unless a device still has them: reconcile from receipts if needed.

**Offline data on devices is not a backup.** It is a cache plus a queue of sales waiting to upload.
