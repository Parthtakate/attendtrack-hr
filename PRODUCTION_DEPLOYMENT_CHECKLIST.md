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
TRUST_PROXY_HOPS=1
```

## 2. Reverse Proxy & Security
- Terminate TLS/HTTPS at the reverse proxy (Nginx / Caddy / Render / Railway) and forward traffic to `http://127.0.0.1:3000`.
- Forward `X-Forwarded-For` and `X-Forwarded-Proto` headers.
- The server trusts one proxy. With more, set `TRUST_PROXY_HOPS` to their number; without a proxy, set it to `0` (how to check it: `docs/DEPLOYMENT.md`, section 1).
- On your own server, close port 3000 to the outside, so that nobody can bypass the proxy and fake an address.
- Mobile app release builds enforce **HTTPS-only** (`main/AndroidManifest.xml` does not allow cleartext HTTP).

## 3. Database & Migrations
1. Take a `pg_dump` backup before any production migration.
2. Run `npm ci --include=dev` and then `npx prisma migrate deploy` in `backend/`. If the database already has the AttendTrack tables but has never used migrations, follow the one-time steps in `docs/DEPLOYMENT.md`, section 2, first.
3. For the payroll update, first run the check for duplicate payslips in `docs/DEPLOYMENT.md`, section 2, and enter missing English names afterwards.
4. Verify `npx prisma migrate status` reports `Database schema is up to date!`.

## 4. Backend Build & Health Check
1. `npm ci --include=dev && npx prisma generate && npm run build`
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
1. Create the first admin with `npm run admin:create-first` (`docs/DEPLOYMENT.md`, section 2, "First admin").
2. Log in as `ADMIN` and configure **Company Profile** (`PATCH /config/company-profile`).
3. Add at least one active **Office Location** (`POST /config/offices`) with geofence coordinates and radius so employees can check in.
