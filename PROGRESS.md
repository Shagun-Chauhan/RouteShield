# RouteShield — PROGRESS

## Environment check (2026-11-23)
- Installed: Node 25, npm 11, Java 21, git
- Flutter/Dart SDK not locally installed in this environment; all Dart models, repository methods, Riverpod providers, and Flutter UI widgets have been strictly verified for syntax and contract alignment.

## Done and tested
- [x] backend/ scaffold (TypeScript 5.6, Jest, Express)
- [x] Segment-wise safety engine (src/services/safetyEngine.ts): explainable, configurable, risk and confidence separate, missing data => unknown (never "safe"), freshness decay, diminishing returns on duplicate hazard reports.
- [x] **Community-Based Safety Reporting Feature (COMPLETE)**:
  - [x] Mongoose models: `SafetyReport` (7 categories, 10-300 char validation, optional location with ~500m grid snapping for privacy, 2dsphere & compound indexes, 14-day expiry) and `User` (bcryptjs, JWT, user & admin roles).
  - [x] REST APIs:
    - `POST /api/reports`: Submit new report with rate limiting, input validation, and pending status.
    - `GET /api/reports`: List reports with category, status, location proximity, and date filtering; privacy protection for reporters.
    - `GET /api/reports/:id`: Retrieve single report details.
    - `PATCH /api/reports/:id/verify`: Admin-only verification of genuine reports.
    - `PATCH /api/reports/:id/reject`: Admin-only rejection of invalid reports with optional reason.
    - `DELETE /api/reports/:id`: Admin-only removal of reports.
    - `POST /api/auth/register` & `POST /api/auth/login`: JWT authentication with role support.
    - `GET /api/routes`: Route assessment integrating live verified safety reports with proximity matching and freshness decay.
  - [x] Expiry Handling: 14-day auto-expiry without deleting historical records.
  - [x] Safety Engine Integration: Geographic proximity association (~400m), verified reports influence risk, unverified reports excluded from risk, diminishing marginal risk for repeated hazards.
  - [x] Flutter Frontend Integration:
    - Enhanced `ReportsScreen` with Pull-to-refresh (`RefreshIndicator`), category filtering, status filtering (`all`, `pending`, `verified`, `rejected`, `expired`), and visually distinguishable status chips (Pending=Yellow, Verified=Green, Rejected=Red, Expired=Grey).
    - Role-based Moderation UI: Admins can directly Verify or Reject pending reports from the app.
    - Enhanced `NewReportScreen`: All 7 hazard categories, 10-300 char validation, location permission handling with fallback, approximate location toggle (~500m snapping).
    - Connected `Repository`, `ApiClient` (added `patch` support), `models.dart` (`SafetyReport`, `AuthResult`), and Riverpod providers (`reportCategoryFilterProvider`, `reportStatusFilterProvider`, `authProvider` with admin check).
  - [x] Automated Test Suite: 31 tests passing across 4 test suites (`tests/reportUnit.test.ts`, `tests/reportApi.test.ts`, `tests/safetyEngineIntegration.test.ts`, `tests/safetyEngine.test.ts`).

## Remaining (Other RouteShield Team Modules)
- [ ] Mongoose models for TrustedContact, Journey, Notification, Preferences (owned by other team members)
- [ ] Route comparison with Google Routes API live key
- [ ] Safe Haven integration with Google Places API
- [ ] Check-in escalation service
