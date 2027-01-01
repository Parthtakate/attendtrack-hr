# AttendTrack HR — Production Deployment & Rollback Guide

## 1. Backend (Railway / Render)
- **Runtime:** Node.js 20 LTS
- **Build Command:** `npm ci --include=dev && npx prisma generate && npm run build` (`NODE_ENV=production` would otherwise leave out the build tools)
- **Start Command:** `npm run start:prod`
- **Health Check:** `GET /api/v1/health`
- **Required Environment Variables:**
  - `NODE_ENV=production`
  - `PORT=3000`
  - `DATABASE_URL` (Supabase PostgreSQL connection string with `?sslmode=require`)
  - `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (rotate quarterly): two different random values of at least 32 characters, otherwise the server does not start. Make each with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. After a change everyone signs in again
  - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
  - `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`
  - `SENTRY_DSN`
- **Optional:** `TRUST_PROXY_HOPS`, the number of proxies in front of the server (default 1 in production). Set it to `0` if the server is reached directly, otherwise callers can fake their address. To check it, sign in once: the newest `ipAddress` in the `audit_logs` table must be your own address. If it is not, raise the number by one and try again.

## 2. Database (Supabase PostgreSQL)
- Enable daily automated backups and PITR (7-day retention).
- **New, empty database:** `npx prisma migrate deploy` in `backend/` creates everything.
- **Database that already has the AttendTrack tables:** back it up, then do this once, in this order:
  1. If `attendance` has no `lastLocationAt` column yet:
     ```sql
     ALTER TABLE "attendance" ADD COLUMN "lastLocationAt" TIMESTAMP(3), ADD COLUMN "locationAlertAt" TIMESTAMP(3);
     ```
  2. `npx prisma migrate resolve --applied 20261230000000_init` tells Prisma that the tables exist.
  3. `npx prisma migrate deploy` adds the new leave fields and converts existing leave and balances.
- Run `npx prisma migrate deploy` before starting each new server version. Never use `prisma db push` on live data.
- **Payroll update** (three migrations from `20261230180000_payroll_fixes` on). Stop the old server and back up first. This must return no rows, otherwise the migration stops; have the duplicates checked by hand:
  ```sql
  SELECT "batchId", "employeeId", count(*) FROM "payroll_snapshots" GROUP BY 1, 2 HAVING count(*) > 1;
  ```
  Run `npm ci` again because of the new package `@pdf-lib/fontkit`, and check that `dist/modules/payroll/fonts` exists after the build. Drafts from before the update must be generated again.
- Payroll shows English names. For everyone whose name is saved in another script, HR or an admin enters the **English Name** under Employee Details. Until then payroll cannot be finalized.
- After the leave update, HR or an admin must enter the days per leave type in the app (**Leave Balances**), every year. Paid leave cannot be requested before that.
- The old app cannot reject leave in the reports screen any more, because a reason is now required. Release the new app together with the server.

### First admin
Once, in `backend/` on the server, after the migrations and the build:
```bash
export FIRST_ADMIN_NAME='Full Name' FIRST_ADMIN_PHONE='+91XXXXXXXXXX'
read -rs FIRST_ADMIN_PASSWORD && export FIRST_ADMIN_PASSWORD   # type it, at least 12 characters
npm run admin:create-first
unset FIRST_ADMIN_PASSWORD
```
It refuses when there is already an admin. This admin creates all other accounts in the app. Never run `prisma:seed:dev` for a live database. If that was ever done, change the passwords of the four test accounts (codes ending in `-DEV-001`) or deactivate them.

### Attendance from before the security update
This lists check-ins that pretended to be leave. Each one may have been paid as a full day, so have HR check them:
```sql
SELECT "employeeId", "date", "status" FROM "attendance" WHERE "deviceId" = 'SYSTEM' AND "checkInSelfie" <> 'LEAVE';
```

## 3. Android Release Build (Firebase App Distribution)
- Configure `mobile/android/key.properties` and release keystore (never commit `.jks`/`.keystore`).
- Build release APK/AAB with production HTTPS API URL:
  ```bash
  flutter build apk --release --dart-define=API_BASE_URL=https://api.yourdomain.com/api/v1
  ```
- Distribute via Firebase App Distribution and update `minAndroidVersion` via `PATCH /api/v1/config/app-version`.

## 4. Rollback Procedure
- **Backend:** Roll back to the previous deployment in Railway/Render dashboard.
- **Database:** Restore from Supabase PITR snapshot if a schema change caused regression.
- **Mobile:** Distribute previous APK build via Firebase App Distribution and adjust `minAndroidVersion` if needed.
