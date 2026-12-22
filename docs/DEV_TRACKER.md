# AttendTrack HR — Development Tracker

**Blueprint:** AttendTrack HR – Final Production Blueprint (v3)  
**Target Scale:** 100–200 employees (Single-Company, SalaryBox Model)

## Phase Status

| Phase | Description | Status | Notes |
|---|---|---|---|
| Phase 1 | New repository structure & dev environment | In Progress | `attendtrack-hr/{backend,mobile,docs,infrastructure}` |
| Phase 2 | Prisma schema and database | Pending | ULIDs, soft deletes, all core tables |
| Phase 3 | Authentication and four-role RBAC | Pending | Phone + password, JWT + refresh rotation, ADMIN/HR/SUPERVISOR/EMPLOYEE |
| Phase 4 | Flutter foundation and authentication | Pending | Riverpod, Dio, flutter_secure_storage |
| Phase 5 | Selfie attendance | Backend Verified / Mobile Scaffolded | R2 private storage, atomic check-in/out, 12 Jest tests passing; Flutter UI written (flutter CLI not in PATH) |
| Phase 6 | GPS background tracking | Backend Verified / Mobile Scaffolded | `POST /api/v1/location/ping`, 90m health check, 8 Jest tests passing; `flutter_foreground_task` service & hooks written (flutter CLI not in PATH) |
| Phase 7 | Location timeline | Backend Verified / Mobile Scaffolded | `GET /api/v1/location/timeline`, chronological sort, Haversine distance, 1h signed URLs, 4 new Jest tests (24 total); Flutter timeline screen written (flutter CLI not in PATH) |
| Phase 8 | Leave management | Backend Verified / Mobile Scaffolded | `LeavesModule` + `FcmModule`, balances, overlap check, approval/rejection & reversal, 7 new Jest tests (31 total); Flutter leave UI written (flutter CLI not in PATH) |
| Phase 9 | Simple payroll and payslips | Backend Verified / Mobile Scaffolded | `PayrollModule`, `version`ed `payroll_batches`, `pdf-lib` + R2 1h signed URLs, 6 new Jest tests (37 total); Flutter payroll & payslip UI written (flutter CLI not in PATH) |
| Phase 10 | Notifications and force updates | Backend Verified / Mobile Scaffolded | `AppConfigModule` (`GET/PATCH /config/app-version`), `POST /auth/fcm-token`, payroll & leave FCM, 6 new Jest tests (43 total); Flutter FCM & `ForceUpdateScreen` + tests written (flutter CLI not in PATH) |
| Batch 5 (Audit Implementation) | Supervisor Screens, Role Dashboards & Final Inventory | Backend PASS / Mobile Integrated (Flutter CLI BLOCKED) | `SupervisorMyTeamScreen`, `SupervisorTeamAttendanceScreen`, `supervisor_test.dart`, all 4 role dashboards in `RoleHomeScreen` |
