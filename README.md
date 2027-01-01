# AttendTrack HR

Attendance, leave and payroll for one company, made for India. Employees check in and out with a selfie and GPS from an Android phone; while they are checked in, the phone sends its location every 30 minutes. HR and admins manage employees, shifts, holidays, leave and payroll; supervisors see their team.

Two parts:

- **Server** (`backend/`): NestJS 10, Prisma 5, PostgreSQL. Selfies and payslips are stored in Cloudflare R2.
- **App** (`mobile/`): Flutter, Android only. Package name `com.attendtrack.hr`.

## Folders

| Folder or file | What it is |
|---|---|
| `backend/` | The API server. `backend/.env.example` lists every setting with a comment |
| `backend/Dockerfile` | Builds the server as a Docker image (one way to run it; not the only one) |
| `mobile/` | The Android app |
| `docs/DEPLOYMENT.md` | Step-by-step guide to put a live system up and keep it running |
| `docs/PRIVACY_NOTICE.md` | The privacy notice the app shows; publish it at a public URL |
| `PRODUCTION_DEPLOYMENT_CHECKLIST.md` | One-line launch checklist |
| `infrastructure/` | Backup and restore scripts, what runs where, how to read the health check |
| `build-release.ps1` | Builds the signed release APK (and `.aab`) for the live server |
| `start-local.ps1`, `run-app.ps1` | Run everything on this PC (below) |
| `maestro/` | Phone UI test scripts |
| `docs/AUDIT_REPORT_*.md` | Code audits. Kept on this machine only: git ignores them through `.git/info/exclude`, so they are not pushed |

## Run it on this PC (Windows)

The tools are portable copies under `C:\Users\<you>\dev` (Node 20, PostgreSQL 17, Flutter, JDK 17, Android SDK). The scripts put them on the PATH themselves; nothing needs to be installed system-wide.

1. Copy `backend/.env.example` to `backend/.env` and fill in `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (the comment in the file says how to make them).
2. `powershell -ExecutionPolicy Bypass -File .\start-local.ps1` starts PostgreSQL and the API at `http://localhost:3000` (API description at `/api/docs`; it is hidden when `NODE_ENV=production`).
3. In a second terminal, `powershell -ExecutionPolicy Bypass -File .\run-app.ps1` starts the Android emulator and the app on it.
4. Test accounts for a local database only: `npm run prisma:seed:dev` in `backend/` (it refuses to run against anything but a local database).

Tests: `npm test` and `npm run test:integration` in `backend/`; `flutter test` in `mobile/`.

## Going live

Read `docs/DEPLOYMENT.md` once from top to bottom, then work through `PRODUCTION_DEPLOYMENT_CHECKLIST.md`.
