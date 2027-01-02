# AttendTrack HR — Putting a live system up

One guide, in the order to do things, for a company of up to about 50 people with one server. Shell commands are for the server (Linux) unless marked Windows. `<like this>` means: your own value. The short checklist is `PRODUCTION_DEPLOYMENT_CHECKLIST.md`.

Before you start: read `docs/PRIVACY_NOTICE.md`, and decide who the two admins will be.

## 1. Accounts you need

| What | For | Notes |
|---|---|---|
| Server hosting | Runs the API (Node 20) | Railway, Render, or any Linux machine with Docker. It must give you an https address (they all do) |
| PostgreSQL | The database | Supabase (pick Mumbai or Singapore), the host's own PostgreSQL, or your own. Version 15 or newer |
| Cloudflare R2 | Selfies and payslip PDFs | One private bucket. Cloudflare account > R2 > Create bucket (for example `attendtrack-private`), then Manage R2 API tokens > token with Object Read & Write on that bucket. Note the account id, access key id and secret |
| (or) Supabase Storage | Selfies and payslip PDFs, without a card | In the same Supabase project: Storage > New bucket, **private** (for example `attendtrack-private`). Then Storage > Settings > S3 access keys > New access key. Note the S3 endpoint URL, the region, the access key id and the secret. Set `R2_ENDPOINT` + `R2_REGION` instead of `R2_ACCOUNT_ID` |
| Firebase (optional) | Push notifications | You can launch without it: every notice also appears as a list in the app. Without Firebase the `FCM_*` settings stay empty and the server only logs the notifications |
| Google Play (optional) | Handing out the app through the store | Needs a developer account, the public privacy policy URL and a location declaration (section 6.2). Direct APK install works without Play |
| A domain (optional) | A stable address for the API | Railway and Render give you an https address for free; your own domain is nicer but not needed |

## 2. Database

### 2.1 Create it
Supabase: New project, write down the database password. Take the **direct** connection string (not the "pooler" one) and add the schema:

```
postgresql://postgres:<password>@<host>:5432/postgres?schema=public&sslmode=require
```

This is `DATABASE_URL` in section 3.1.

### 2.2 Create the tables
From the `backend/` folder on the server (or on your PC with `DATABASE_URL` pointing at the live database):

```sh
npm ci && npx prisma migrate deploy
```

`migrate deploy` applies only the migrations that are not yet applied, never deletes data and is safe to run again. Never run `prisma migrate dev`, `prisma db push` or `npm run prisma:migrate:dev` against the live database. With Docker (section 3.2) this step runs by itself at every start. Check: `npx prisma migrate status` says the schema is up to date.

### 2.3 Supabase only: close the Data API
Supabase exposes every table in `public` over HTTP (PostgREST) with the project's public "anon" key. The tables Prisma creates have no row-level security, so without this step anyone with the anon key can read users, password hashes and salaries.

In the Supabase dashboard: Project Settings > Data API > turn **Enable Data API** off (if the setting has moved, search the dashboard for "Data API"). The server does not use it: Prisma talks to PostgreSQL directly.

If you cannot turn it off, enable RLS on every table instead, without adding any policy, then the anon key sees nothing. In the SQL editor, once per table (`users`, `refresh_tokens`, `supervisor_teams`, `attendance`, `location_pings`, `leaves`, `leave_balances`, `salary_config`, `payroll_batches`, `payroll_snapshots`, `audit_logs`, `app_config`, `holiday_config`, `company_holidays`, `idempotency_keys`, `field_visits`, `shifts`, `shift_assignments`, `office_locations`, `_prisma_migrations`):

```sql
ALTER TABLE public."<table>" ENABLE ROW LEVEL SECURITY;
```

Check afterwards, whichever way you chose:

```sh
curl -H "apikey: <anon key>" https://<project>.supabase.co/rest/v1/users
```

must return an error or `[]`, never rows.

### 2.4 Backups on
- Supabase: Database > Backups. **The Free plan has no automatic backups.** Either use the Pro plan (daily backups, point-in-time recovery as an option) or run `infrastructure/backup-db.sh` daily from a machine that is always on, and copy the files elsewhere.
- Other hosts: turn on their daily backup, keep at least 7 days.
- In every case, do the restore drill once before launch: `infrastructure/README.md`.

### 2.5 If the database already exists
Only for a database that already has the AttendTrack tables from before migrations were used. Back it up, then once, in this order:

1. If `attendance` has no `lastLocationAt` column yet:
   ```sql
   ALTER TABLE "attendance" ADD COLUMN "lastLocationAt" TIMESTAMP(3), ADD COLUMN "locationAlertAt" TIMESTAMP(3);
   ```
2. `npx prisma migrate resolve --applied 20261230000000_init` tells Prisma that the tables exist.
3. `npx prisma migrate deploy` adds everything newer.

Before the payroll migrations (`20261230180000_payroll_fixes` onwards) this must return no rows; otherwise the migration stops and the duplicates must be checked by hand:

```sql
SELECT "batchId", "employeeId", count(*) FROM "payroll_snapshots" GROUP BY 1, 2 HAVING count(*) > 1;
```

After the update: payroll needs an **English name** for everyone whose name is saved in another script (HR enters it under Employee Details), payroll drafts from before the update must be generated again, and HR must enter the leave allowances (section 5, step 7). Check-ins from before the security update that pretended to be leave, for HR to review:

```sql
SELECT "employeeId", "date", "status" FROM "attendance" WHERE "deviceId" = 'SYSTEM' AND "checkInSelfie" <> 'LEAVE';
```

## 3. Server

### 3.1 Settings (environment variables)
Every setting, with what breaks without it. `backend/.env.example` has the same list with comments. On Railway/Render enter them on the service's Variables page; with Docker, put them in a file and pass `--env-file`.

| Variable | Required | Default | What it does, and what breaks without it |
|---|---|---|---|
| `NODE_ENV` | yes | – | Must be exactly `production`. Otherwise selfies and payslips are written to the server's disk (`.local-storage`) instead of R2 and are lost at the next deploy, the API description `/api/docs` is public, the log is at debug level, and the health check says `storage: local` |
| `PORT` | no | `3000` | Port the server listens on. Railway and Render set it themselves |
| `DATABASE_URL` | yes | – | PostgreSQL connection (section 2.1). The server does not start without it |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | yes | – | Two **different** random values of at least 32 characters; the server refuses to start otherwise. Make each with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Changing them signs everyone out |
| `JWT_ACCESS_EXPIRY` | no | `15m` | How long one sign-in token lasts |
| `JWT_REFRESH_EXPIRY` | no | `7d` | How long the app stays signed in without use |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | yes in production | – | Cloudflare R2 access. Missing in production: every check-in fails with "R2 storage is not configured" |
| `R2_ENDPOINT`, `R2_REGION` | only with Supabase Storage | – | Point the same keys at another S3-compatible storage. For Supabase: `R2_ENDPOINT=https://<project-ref>.storage.supabase.co/storage/v1/s3`, `R2_REGION` = the project region (for example `ap-south-1`), keys from Storage > Settings > S3 access keys, and leave `R2_ACCOUNT_ID` empty |
| `R2_BUCKET_NAME` | no | `attendtrack-private` | The bucket name |
| `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` | no | – | Firebase service account for push. Empty: notifications are only logged. `FCM_PRIVATE_KEY` goes on one line with `\n` for line breaks; the server converts them |
| `SENTRY_DSN` | no | – | Not wired yet: the server sends nothing to Sentry. Leave empty |
| `TRUST_PROXY_HOPS` | no | `1` in production, else `0` | Number of proxies (load balancer, reverse proxy) in front of the server, so the real client address reaches the audit log and the request limits. Too low: callers can fake their address. Too high: every request seems to come from the proxy and the limits hit everyone at once. Check: sign in once; the newest `ipAddress` in `audit_logs` must be your own address. If it is the proxy's, raise the number by one |
| `APP_UPDATE_URL` | no | empty | Link the app opens when a forced update is required (Play page or APK download). Set it before you ever raise the minimum version (section 6.4) |
| `GEOCODING_URL`, `REVERSE_GEOCODING_URL` | no | `https://nominatim.openstreetmap.org/search`, `.../reverse` | Address lookup for field visits. The public OpenStreetMap service is fine for a few lookups a day; heavy use needs your own provider |
| `VISIT_GEOFENCE_RADIUS_M` | no | `100` | Field visits: metres from the visit address within which a check counts, when the visit has no radius of its own |
| `GPS_ACCEPTABLE_ACCURACY_M` | no | `75` | Field visits: worst GPS accuracy (metres) accepted for a check |
| `RETENTION_LOCATION_DAYS` | no | `90` | The daily clean-up deletes location points older than this. Must match the privacy notice |
| `RETENTION_SELFIE_DAYS` | no | `180` | Same for selfies. Must match the privacy notice |
| `RETENTION_KEYS_DAYS` | no | `7` | Same for stored request keys (technical data, nothing personal) |

### 3.2 Build and start
**Without Docker** (Railway, Render; Node 20; root directory `backend`):

- Build command: `npm ci --include=dev && npx prisma generate && npm run build` (`--include=dev` because with `NODE_ENV=production` npm would skip the build tools)
- Start command: `npx prisma migrate deploy && npm run start:prod` (pending migrations first, then the server; Render users can put the first part in "Pre-Deploy Command" instead)

**With Docker** (`backend/Dockerfile`):

```sh
docker build -t attendtrack-api backend/
docker run -d --name attendtrack-api --restart unless-stopped --env-file backend/.env -p 127.0.0.1:3000:3000 attendtrack-api
```

The container runs `prisma migrate deploy` and then the server at every start. The Dockerfile was written on a PC without Docker and has not been run yet: build it once on the host and read the output before relying on it.

**HTTPS.** The server speaks plain HTTP on port 3000. Railway and Render put https in front by themselves. On your own machine, a reverse proxy (Caddy needs two lines of config) terminates https and forwards to `127.0.0.1:3000`; keep port 3000 closed to the outside, otherwise callers can bypass the proxy and fake their address. The release app refuses any address that is not https.

**One instance only.** Request limits and the daily clean-up run inside the process. Two instances would double the limits and run the clean-up twice.

### 3.3 Health check
`GET https://<api>/api/v1/health` answers, like every call of this API, `{"success": true, "data": {...}}`. Inside `data`:

- `status`: `ok` means the database answered.
- `migrations`: number of applied migrations. Must equal the number of folders in `backend/prisma/migrations` (6 after the launch update). Fewer: run `npx prisma migrate deploy`.
- `storage`: `r2` or `local`. On a live server it must be `r2`; `local` means `NODE_ENV` or the `R2_*` settings are wrong and files will be lost. Fix it before anyone checks in.
- `timestamp`, `timezone` (`Asia/Kolkata`).

No answer or a non-200 status: server or database down. Use this address for the host's health check and for an uptime monitor, at most once a minute: the endpoint shares the request limits (60 per minute per caller).

## 4. First admin, then the second
On the server, in `backend/`, after the build and the migrations (Docker: `docker exec -it attendtrack-api sh` first):

```sh
export FIRST_ADMIN_NAME='Full Name' FIRST_ADMIN_PHONE='+91XXXXXXXXXX'
read -rs FIRST_ADMIN_PASSWORD && export FIRST_ADMIN_PASSWORD   # type it, at least 12 characters, then Enter
npm run admin:create-first                                      # Docker: node dist/create-first-admin
unset FIRST_ADMIN_PASSWORD
```

It works once and refuses as soon as any admin exists. Railway/Render without a shell: run it from your PC with `DATABASE_URL` pointing at the live database (`npm ci && npx prisma generate && npm run build` first; it runs from `dist/`). Keep the password in a password manager.

Then sign in to the app with that phone number and create the **second admin** straight away (User Management > Add, role Admin, and give that person the phone). Reason: an admin cannot reset their own device binding or undo their own mistakes, so with one admin a lost phone means database surgery (section 9).

Never run `npm run prisma:seed:dev` against the live database. It refuses unless the database is local, but do not try.

## 5. Company setup in the app (admin and HR)
Later steps need the earlier ones, so keep the order.

1. **Company profile** (Admin > Settings > Company Profile): name and address.
2. **Holidays and weekly off** (Holiday Management): choose the state calendar for 2027 and add company holidays; the default weekly off is Sunday. Payroll counts working days from this, so finish it before the first payroll month starts.
3. **Shifts**: create each shift with start and end in 24-hour `HH:MM` form (`09:30`, not `9:30am`), then assign people. Shifts that start before midnight are not handled correctly yet (audit point F12); use day shifts.
4. **Office location**: add one **only if everyone works at that place**. With an office set, a check-in farther away than its radius is refused. For people who work outside, HR or an admin sets the per-employee flag **"can check in anywhere"** (geofence exempt) in Employee Details. If nobody works at one fixed place, add no office.
5. **Employees** (Admin > User Management > Add): phone number with `+91`, role, supervisor. Then in Employee Details: **English name** (payroll refuses names in other scripts), **joining date**, department. The admin gives each person a first password (at least 10 characters); they change it in the app afterwards (Change password).
6. **Salary entry** per person (Configure Salary): monthly salary or daily wage. No salary entry, no payslip.
7. **Leave allowances for 2027** (HR > Leave Balances): days per paid leave type (sick, casual, earned), per person or for everyone. Nobody can apply for paid leave until this is done. Repeat it every new year: nothing carries over and nothing happens by itself on 1 January.
8. **First sign-in of each person**: install the app, sign in, accept the privacy notice, allow camera, location ("While using the app" is enough: tracking runs as a visible notification service) and notifications. Watch one check-in and check-out on a real phone before the rest of the company starts.

## 6. The app: build and hand out

### 6.1 Build (Windows, this PC)
Once per PC the two key files must be in place: `mobile/android/key.properties` and `mobile/android/app/upload-keystore.jks` (from the key backup, section 6.3). Then, from the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\build-release.ps1 -ApiBaseUrl https://<api>/api/v1
```

Add `-Bundle` to also get the `.aab` for Google Play. The script stops on a non-https address or a missing key file, and the app itself refuses to run as a release build without an https `API_BASE_URL`. Output:

- `mobile\build\app\outputs\flutter-apk\app-release.apk`
- `mobile\build\app\outputs\bundle\release\app-release.aab` (with `-Bundle`)

The version is in `mobile/pubspec.yaml` (`version: 1.0.0+1`). Raise the part before `+` (`1.0.1`) for every release the server should be able to tell apart, and the number after `+` every time you hand out a new build. The app reads its version from the package and reports the first part to the server for the forced-update check.

### 6.2 Handing out
- **Direct install** (simplest for 50 people): share the APK through a link (company drive) or install it with a cable. Phones ask once to allow installs from that source. Updates: share the new APK; it installs over the old one because it is signed with the same key.
- **Google Play** (internal testing or production): upload the `.aab`. Play asks for the public privacy policy URL (`docs/PRIVACY_NOTICE.md`), the Data safety form (location, photos, personal details are collected) and a location declaration because the app uses a location foreground service: describe the check-in and tracking notification, with a short screen video. Review takes days; plan for it.
- The package name is `com.attendtrack.hr`. It can never change after the first install without everyone uninstalling and reinstalling.

### 6.3 The signing key
`upload-keystore.jks` and `key.properties` were made on 2027-01-02 (alias `upload`, RSA 2048, valid about 27 years) and copied to `C:\Users\HP\dev\attendtrack-release-key\` together with a `README.txt`. **Copy that folder to two more safe places now**: a password manager (attach both files) and an encrypted USB drive or a private cloud drive. Never commit them (git ignores them), never send them in chat or email.

If both copies are lost, no update can ever be installed over the app that is on the phones: every phone must uninstall and reinstall, and a Play listing would need a new package name. If you use Google Play with Play App Signing, Google keeps the final key and this one is the upload key; losing it is then recoverable through Play support, but slow.

### 6.4 Forced update
When an old app version must not be used any more:

1. Set `APP_UPDATE_URL` on the server (Play page or the APK link) and restart it.
2. Hand out the new app first and give people a day or two.
3. Then, as admin, raise the minimum version: App Config in the app, or `PATCH /api/v1/config/app-version` with `{"minAndroidVersion": "1.1.0", "forceUpdateMessage": "Please update AttendTrack HR to continue."}`. Everyone below that version sees the update screen and nothing else.

## 7. Release order for updates
Server first, app second: the server always accepts the previous app, while the new app may need the new server.

1. Back up the database: `infrastructure/backup-db.sh`.
2. Deploy the server (migrations run first). Check `/api/v1/health`: `migrations` went up if the update had one, `storage` is `r2`.
3. With one phone on the old app: sign in, check in.
4. Hand out the new app. Only then raise the minimum version (section 6.4), if the old app must go.

If the new server is broken: put the previous version back on the host (Railway/Render: Rollback on the deployment; Docker: run the previous image). Migrations are not rolled back; they are written to add, not remove, so the old server keeps working. If data was lost: `infrastructure/restore-db.sh` (`infrastructure/README.md`).

## 8. Routines

| When | Who | What |
|---|---|---|
| Daily, automatic | server, host | Host backup. The server's clean-up deletes old location points, selfies and request keys |
| Daily or weekly | you | `infrastructure/backup-db.sh`, copy the file off the server (daily if the host has no backups) |
| Monthly, before payroll | HR | Check attendance corrections; generate the payroll draft, compare it with the current method, finalize; employees then see their payslips |
| Monthly | you | Open `/api/v1/health`, look at the host's log for errors, check database and bucket size |
| Quarterly | you | Rotate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (everyone signs in again); review who is admin |
| Every December | HR | Add next year's holidays (the built-in calendar ends with 2027, audit point F31); on 1 January enter the new year's leave allowances |
| Every release | you | Section 7 |

## 9. When things go wrong

- **The only admin is locked out** (deactivated, password forgotten, phone lost). With two admins the other one fixes it in the app: Reset password, Reset device binding, reactivate. With one admin, on the database: reactivate with `UPDATE users SET "isActive" = true WHERE phone = '+91...';`. For a forgotten password make a new hash on your PC in `backend/` with `node -e "console.log(require('bcrypt').hashSync('<new password, 10+ characters>', 10))"` and run `UPDATE users SET "passwordHash" = '<hash>' WHERE phone = '+91...';`, then change it in the app. For a lost phone: `UPDATE users SET "deviceId" = NULL WHERE phone = '+91...';`. Create the second admin right after.
- **A phone is lost or replaced**: Admin > User Management > that person > Reset Device Binding. This also signs out all their sessions. The person then signs in on the new phone. An admin cannot do this for themselves: the other admin does it.
- **A password is forgotten**: Admin > User Management > that person > Reset password; tell the person the new one in person or by phone; they change it in the app (Change password, at least 10 characters). The app's Forgot password screen only tells people to ask the admin; no SMS is sent.
- **Check-in says "Outside office geofence"**: the person works away from the office. Set "can check in anywhere" on them, or check the office radius.
- **Check-in fails with "R2 storage is not configured"**: `R2_*` settings missing or `NODE_ENV` is not `production`. Fix the settings, restart.
- **Everyone is signed out at once**: the JWT secrets changed (rotation, or a redeploy with different variables). Expected; people sign in again.
- **Health shows fewer migrations than folders**: `npx prisma migrate deploy` in `backend/`.
- **Database restored from a backup**: run `npx prisma migrate deploy` too, then tell people that everything after the backup time is gone (check-ins, leave requests) and must be entered again.
