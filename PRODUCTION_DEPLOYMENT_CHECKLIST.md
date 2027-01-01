# AttendTrack HR — Launch checklist

One line each. The numbers in brackets are sections of `docs/DEPLOYMENT.md`. Tick them in order.

## Accounts and database
- [ ] Hosting, PostgreSQL and Cloudflare R2 accounts exist; Firebase decided yes or no (1)
- [ ] Database created; `npx prisma migrate deploy` run; `npx prisma migrate status` says up to date (2.1, 2.2)
- [ ] Supabase only: Data API turned off, or RLS on every table; checked with the curl call (2.3)
- [ ] Host backups on; Supabase Free has none, then daily `infrastructure/backup-db.sh` from an always-on machine (2.4)
- [ ] Restore drill done once into a test database and timed (`infrastructure/README.md`)

## Server
- [ ] `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` generated, different, 32+ characters (3.1)
- [ ] `NODE_ENV=production` (3.1)
- [ ] R2 bucket created; the four `R2_*` settings entered (3.1)
- [ ] `TRUST_PROXY_HOPS` checked: newest `ipAddress` in `audit_logs` is your own (3.1)
- [ ] `APP_UPDATE_URL` set to the Play page or the APK link (3.1)
- [ ] Retention days agreed and the same as in the privacy notice: 90 location, 180 selfies (3.1)
- [ ] Server reachable over https only; port 3000 closed to the internet; one instance (3.2)
- [ ] If Docker: `backend/Dockerfile` built and started once on the host (3.2)
- [ ] `/api/v1/health` shows `status: ok`, `migrations: 6`, `storage: r2` (3.3)
- [ ] `/api/docs` is not reachable on the live server (3.1)

## People
- [ ] First admin created with `npm run admin:create-first`; password in a password manager (4)
- [ ] Second admin created in the app (4)
- [ ] Dev seed never run against the live database (4)

## Privacy (`docs/PRIVACY_NOTICE.md`)
- [ ] `[Company name]` and `[contact]` filled in, in the document and in the app text
- [ ] Notice read by a lawyer
- [ ] Notice published at a public URL; the same URL entered in Google Play if Play is used

## App
- [ ] Signing key in three places: `C:\Users\HP\dev\attendtrack-release-key`, a password manager, an encrypted drive (6.3)
- [ ] Release APK built with `build-release.ps1 -ApiBaseUrl https://<api>/api/v1`; package name `com.attendtrack.hr` (6.1)
- [ ] APK installed on one real phone: sign in, accept the notice, check in with selfie, location shows in the timeline, check out (5.8)
- [ ] If Play: `.aab` uploaded, Data safety form, location declaration, privacy URL (6.2)

## Company data in the app
- [ ] Company profile, 2027 holidays and weekly off, shifts in `HH:MM` (5.1 to 5.3)
- [ ] Office location only if everyone works there; field staff flagged "can check in anywhere" (5.4)
- [ ] Every employee: phone, role, supervisor, English name, joining date, salary entry (5.5, 5.6)
- [ ] 2027 leave allowances per paid leave type entered (5.7)

## Trial, then go
- [ ] 3 to 5 people use it for two weeks on their own phones, one field worker among them if you have any
- [ ] One month's payroll draft compared with the current method before the first real payroll (8)
- [ ] Release order understood: server first, then the app (7)
