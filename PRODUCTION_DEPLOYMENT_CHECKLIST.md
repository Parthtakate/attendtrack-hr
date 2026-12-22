# AttendTrack HR — Production Deployment Checklist

## 1. Backend Environment Template (`backend/.env` on Production Server)
```env
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://<user>:<password>@<host>:5432/attendtrack?schema=public
JWT_ACCESS_SECRET=<strong-random-256bit-secret>
JWT_REFRESH_SECRET=<strong-random-256bit-secret>
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=7d
R2_ACCOUNT_ID=<cloudflare-r2-account-id>
R2_ACCESS_KEY_ID=<cloudflare-r2-access-key>
R2_SECRET_ACCESS_KEY=<cloudflare-r2-secret-key>
R2_BUCKET_NAME=attendtrack-private
FCM_PROJECT_ID=<firebase-project-id>
FCM_CLIENT_EMAIL=<firebase-client-email>
FCM_PRIVATE_KEY=<firebase-private-key>
SENTRY_DSN=<sentry-dsn-optional>
APP_UPDATE_URL=<play-store-or-apk-url>
```

## 2. Reverse Proxy & Security
- Terminate TLS/HTTPS at the reverse proxy (Nginx / Caddy / Render / Railway) and forward traffic to `http://127.0.0.1:3000`.
- Forward `X-Forwarded-For` and `X-Forwarded-Proto` headers.
- Mobile app release builds enforce **HTTPS-only** (`main/AndroidManifest.xml` does not allow cleartext HTTP).

## 3. Database & Migrations
1. Take a `pg_dump` backup before any production migration.
2. Run `npx prisma migrate deploy` in `backend/`.
3. Verify `npx prisma migrate status` reports `Database schema is up to date!`.

## 4. Backend Build & Health Check
1. `npm ci && npm run build`
2. Start server (`node dist/main.js`).
3. Verify `GET https://<your-api-domain>/api/v1/health` returns `200 OK`.

## 5. Mobile Release Build (with Production HTTPS URL)
Build the release APK / AAB with your production HTTPS API URL:
```powershell
flutter build apk --release --dart-define=API_BASE_URL=https://<your-api-domain>/api/v1
flutter build appbundle --release --dart-define=API_BASE_URL=https://<your-api-domain>/api/v1
```

## 6. Keystore & Signing Backup
- Back up `mobile/android/app/upload-keystore.jks` and `mobile/android/key.properties` to a secure, encrypted offline vault (never commit to Git).
- Loss of `upload-keystore.jks` prevents future updates to the same Android package ID (`com.example.attendtrack`).

## 7. Post-Deployment Admin Setup
1. Log in as `ADMIN` and configure **Company Profile** (`PATCH /config/company-profile`).
2. Add at least one active **Office Location** (`POST /config/offices`) with geofence coordinates and radius so employees can check in.
