# AttendTrack HR — Infrastructure

## Services
- **Backend Hosting:** Railway or Render (Node.js 20 LTS, NestJS 10)
- **Database:** Supabase PostgreSQL (Mumbai / Singapore region)
- **File Storage:** Cloudflare R2 (private bucket, signed URLs)
- **Push Notifications:** Firebase Cloud Messaging (FCM)
- **Error Tracking:** Sentry
- **Mobile Distribution:** Firebase App Distribution (Android) / TestFlight (iOS)

## Required Environment Variables (`backend/.env`)
```env
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://postgres:password@localhost:5432/attendtrack?schema=public
JWT_ACCESS_SECRET=<random, at least 32 characters>
JWT_REFRESH_SECRET=<random, at least 32 characters>
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=7d
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=attendtrack-private
FCM_PROJECT_ID=
FCM_CLIENT_EMAIL=
FCM_PRIVATE_KEY=
SENTRY_DSN=
```
