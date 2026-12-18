# Timetable and notification implementation review

Verdict: **FRONTEND CAN START WITH BLOCKERS**.

The notification API and timetable reminders are implemented and have passed
focused security, worker, service, and real PostgreSQL checks. Production sign-off
remains blocked by unavailable race detection and seven existing integration-test
failures reproduced on the unchanged committed baseline. No frontend was changed;
no branch was pushed or merged.

## Existing implementation retained

- Timetable CRUD, teacher schedule ownership, weekday/time validation, offering
  and teacher-assignment checks, and SQL overlap exclusions.
- JWT authentication, current-account checks, RBAC, and shared JSON errors.
- Notification recipient-scoped reads, counts, updates, idempotent mark-read,
  non-null empty repository lists, nullable UUID/time scanning, and deterministic
  ordering.
- Database reminder uniqueness, Lagos date handling, startup/minute scheduling,
  synchronous worker ticks, cancellation, and per-execution timeout.
- Academic lifecycle activation/restoration rules and existing route signatures.

## Corrections

- Registered all four notification endpoints behind the existing teacher guards.
- Rejected unsupported, repeated, empty, malformed, and out-of-range queries;
  used errors.Is for notification-not-found mapping.
- Replaced the single future-minute query with a bounded remaining-lead window,
  so interrupted executions recover before start without volatile cursor state.
- Added source revision matching, active-state and ownership revalidation, and
  source row locking at insertion. A final database guard suppresses inserts
  after lesson start, including statements delayed by lock waits.
- Added transactional invalidation after schedule changes, reassignment, and
  academic-period deactivation. Deleted lessons cascade their notifications.
- Removed duplicated academic resolution from startup in favor of a lifecycle
  service method that reads both active records under its existing advisory lock.
- Fixed shutdown waiting on the rate-limiter completion twice instead of waiting
  for the reminder worker.
- Migration 022 currently already uses CASCADE. Added forward migration 023 so
  an earlier deployed SET NULL foreign key is repaired without rewriting history.
- Updated one existing timetable test to accept PostgreSQL 18's 23001 restricted
  deletion result as well as 23503; the expected referential protection remains.

## Files changed in this task

These files existed in the supplied working tree, including its untracked work:

| File | Purpose of change |
|---|---|
| `cmd/main.go` | Wire notifications, reuse lifecycle resolution, wait for reminder shutdown |
| `routes/routes.go` | Backward-compatible notification setup and protected routes |
| `internal/service/academic_service.go` | Locked active-period read |
| `internal/model/notification.go` | Internal source revision, omitted from JSON |
| `internal/repository/notification_repository.go` | Atomic source eligibility and revision check with row locks |
| `internal/notification/notification_service.go` | Carry the source revision into insertion |
| `internal/handler/notification_handler.go` | Strict query validation and wrapped-error handling |
| `internal/worker/timetable_reminder.go` | Bounded catch-up, start-time checks, end-of-day handling |
| `internal/repository/timetable_repository_test.go` | PostgreSQL restricted-delete assertion compatibility |

New files:

| File | Purpose |
|---|---|
| `migrations/023_notification_reminder_integrity.sql` | FK repair, insertion guard, and invalidation triggers |
| `routes/notification_routes_test.go` | Endpoint authorization, identity, UUID/query validation, empty arrays |
| `internal/notification/notification_service_test.go` | School date, honest message timing, revision, identity validation |
| `internal/worker/timetable_reminder_test.go` | Catch-up, retries, dedup delegation, timezone/weekend, cancellation, timeout |
| `internal/repository/notification_repository_test.go` | Real PostgreSQL concurrency, ownership, scanning, edit/reassignment/deletion tests |
| `internal/service/academic_active_period_test.go` | Empty period, switching, remembered-term restoration, read-only resolution |
| `docs/teacher-notifications.md` | Complete frontend API contract and deployment/test commands |
| `docs/teacher-notifications-review.md` | This audit, changed-file inventory, and verification limits |

Existing timetable models, handlers, services, repositories, and migrations
021/022 were inspected and reused. Their untracked status predates this task.

## Verification

- Executed the requested `gofmt -w ./cmd ./internal ./routes`; unrelated formatting
  changes were restored. Scoped files were formatted again after final edits.
- `go vet ./...`: passed.
- `go test ./... -count=1` without a database: passed; PostgreSQL cases skipped.
- Actual PostgreSQL 18.6: used an isolated workspace test cluster on loopback
  port 55432; test helpers create and remove random schemas.
- `go test ./internal/notification ./internal/worker ./internal/handler
  ./internal/repository ./internal/service -count=1` with TEST_DATABASE_URL: passed.
- `go test ./routes -run 'TestNotification|TestTimetable' -count=1`: passed.
- Full suite with PostgreSQL: all packages except routes passed. Seven existing
  term-configuration tests failed. The same seven fail in an independent archive
  of committed HEAD, without these changes:
  - TestTermInitializationAndCustomizedRecords
  - TestTermRosterOfferingsTeachersAndHistoricalAccess
  - TestTermAttendanceContextAndNewAdmission
  - TestTermAPIValidationAndUniqueness
  - TestTermMigrationSafeFailuresAndPreservation/multiple_terms
  - TestTermCompatibilityEnrollmentAndDiscoveryEndpoints
  - TestTermConcurrentStudentMembership
- Six failures involve existing enrollment-active-period expectations; one
  expects a migration safety diagnostic that the baseline does not emit. They
  were left outside this timetable/notification change scope.
- Requested race command was executed and blocked: `go: -race requires cgo;
  enable cgo by setting CGO_ENABLED=1`. Neither GCC nor Clang is on PATH. A passing
  race result is not claimed. Run the exact command in the API contract in
  configured CI before production sign-off.
- Initial default Go cache access was denied. Verification succeeded using a
  workspace-local Go cache.

All migrations through 023 were applied successfully in fresh test schemas.
No application/production database was migrated. Deploy 023 through the existing
runner before starting the new binary. The existing runner does not serialize
concurrent deployments, so run migration startup serially.

Existing authentication, admin/teacher/student authorization, attendance, results,
academic lifecycle, and timetable checks ran in the full suite. The baseline term
failures prevent an unqualified claim that every existing integration test passes.
The API contract is sufficient to start notification frontend development while
those independent failures and race verification are addressed.
