# AttendTrack HR — Infrastructure

What runs where, how backups and restores work, and how to read the health check. The step-by-step setup is in `docs/DEPLOYMENT.md`.

## What runs where

| Part | Where | Notes |
|---|---|---|
| API server (NestJS, Node 20) | One process on the host: Railway, Render, or a Linux machine with Docker (`backend/Dockerfile`) | Run exactly **one** instance. Request limits and the daily clean-up job live in the process memory; two instances would double the limits and run the clean-up twice |
| Database | PostgreSQL 15+: Supabase, the host's managed PostgreSQL, or your own | All tables are in schema `public`; Prisma manages them (`backend/prisma/migrations`). Supabase: Data API off (DEPLOYMENT.md 2.3) |
| Files | Cloudflare R2, one private bucket | Keys `selfies/<user>/<date>-checkin.webp` and `payslips/...`. The server hands out links that expire after one hour; nothing in the bucket is public |
| Push | Firebase Cloud Messaging | Optional. Without it notifications are only written to the log |
| HTTPS | The host's reverse proxy | The server itself speaks plain HTTP on port 3000. Set `TRUST_PROXY_HOPS` (DEPLOYMENT.md 3.1) |
| Restart after a crash | The host's | There is no pm2 or systemd file in this repo. Railway and Render restart a crashed process themselves; with Docker use `--restart unless-stopped`; on a bare machine write a systemd unit |
| Scheduled jobs | Inside the server process | The missing-location check (every 10 minutes) and the daily retention clean-up. No cron on the host is needed for them |

## Backups

Two layers; you need both.

1. **The host's automatic backups.** Supabase: Database > Backups (Pro plan; the Free plan has none). Managed PostgreSQL elsewhere: its daily backup setting, keep at least 7 days, turn on point-in-time recovery if offered.
2. **Your own dump** with `backup-db.sh`, so you have a copy the host cannot lose or lock you out of. Run it daily (cron on an always-on machine) and before every server update:

   ```sh
   DATABASE_URL='postgresql://...' sh infrastructure/backup-db.sh /backups
   ```

   It writes `/backups/attendtrack-<date>-<time>.dump` (PostgreSQL custom format, compressed, schema `public` only). Copy the files off the server: another machine or a cloud drive. Delete dumps older than a month or two. On Windows: open Git Bash, run `export PATH="/c/Users/<you>/dev/postgresql-17/bin:$PATH"`, then the same command.

**R2 bucket.** The selfies and payslip PDFs are not in the database dump, and Cloudflare does not back the bucket up for you. Selfies are deleted after `RETENTION_SELFIE_DAYS` anyway. If you want a copy of the payslips, copy the bucket to a second bucket or a disk now and then with `rclone` (R2 is S3-compatible). If the bucket is lost, the payroll figures stay in the database; only the PDF files and the selfies are gone.

## Restore

`restore-db.sh` loads a dump into the database in `DATABASE_URL`, **replacing** the AttendTrack tables there. It asks you to type `RESTORE` first.

```sh
DATABASE_URL='postgresql://...' sh infrastructure/restore-db.sh /backups/attendtrack-2027-01-02-0300.dump
```

For a real restore: stop the server, restore, run `npx prisma migrate deploy` in `backend/`, start the server, open the health check. Everything entered after the backup time is gone and must be entered again.

### Restore drill, once before launch
1. Make a backup of the live database with `backup-db.sh`.
2. Create a second, empty database (your PC's PostgreSQL, or a second Supabase project).
3. Restore into it with `restore-db.sh` (its `DATABASE_URL` is the test database).
4. Start a server on your PC against it (`DATABASE_URL` in `backend/.env`) and open `http://localhost:3000/api/v1/health`: `migrations` must show the same number as the live server. Sign in as the admin in the app pointed at it, or check a table in `psql`.
5. Write down how long it took. That is how long the company is without the system after a database loss.

## Health endpoint

`GET https://<api>/api/v1/health` answers `{"success": true, "data": {...}}`. Inside `data`:

| Field | Good value | If not |
|---|---|---|
| `status` | `ok` | The database did not answer (no answer at all: the server is down) |
| `migrations` | the number of folders in `backend/prisma/migrations` (6 after the launch update) | Fewer: `npx prisma migrate deploy` was not run |
| `storage` | `r2` | `local`: `NODE_ENV` is not `production` or the `R2_*` settings are missing; files are being written to the server's disk and will be lost |
| `timestamp`, `timezone` | current time, `Asia/Kolkata` | – |

Point the host's health check and an uptime monitor at it, **no more often than once a minute**: the endpoint shares the request limits (60 per minute per caller), so a fast monitor gets `429` and false alarms.

## Scripts in this folder

| File | What it does |
|---|---|
| `backup-db.sh` | `pg_dump` of schema `public` to a dated `.dump` file |
| `restore-db.sh` | `pg_restore --clean --if-exists` of such a file, after confirmation |

Both need the PostgreSQL client tools (`pg_dump`, `pg_restore`) of the same or a newer major version than the server, and `DATABASE_URL` in the environment. They remove Prisma's `?schema=public` parameter from the URL themselves.
