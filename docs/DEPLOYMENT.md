# AttendTrack HR — Production Deployment & Rollback Guide

## 1. Backend (Railway / Render)
- **Runtime:** Node.js 20 LTS
- **Build Command:** `npm ci && npx prisma generate && npm run build`
- **Start Command:** `npm run start:prod`
- **Health Check:** `GET /api/v1/health`
- **Required Environment Variables:**
  - `NODE_ENV=production`
  - `PORT=3000`
  - `DATABASE_URL` (Supabase PostgreSQL connection string with `?sslmode=require`)
  - `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (rotate quarterly)
  - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
  - `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`
  - `SENTRY_DSN`

## 2. Database (Supabase PostgreSQL)
- Enable daily automated backups and PITR (7-day retention).
- Sync schema safely: `npx prisma migrate deploy` (after baselining `prisma/migrations`).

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
