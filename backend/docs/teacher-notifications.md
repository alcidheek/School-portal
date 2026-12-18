# Teacher notifications: frontend contract and verification

All endpoints require `Authorization: Bearer <JWT>` for an active `TEACHER` account.
Admins and students receive 403. Missing, expired, revoked, or invalid credentials
receive 401. Identity comes exclusively from the authenticated user context.

| Method | Full path | Query | Success |
|---|---|---|---|
| GET | `/api/v1/teacher/notifications` | Optional `limit`: integer 1–100, default 20 | 200, notification list |
| GET | `/api/v1/teacher/notifications/unread-count` | None | 200, unread count |
| PATCH | `/api/v1/teacher/notifications/{id}/read` | None | 204, empty body |
| PATCH | `/api/v1/teacher/notifications/read-all` | None | 200, updated count |

PATCH requests require no body. List results are ordered by `created_at DESC,
id DESC`. This follows the existing bounded-list architecture: there is no cursor
or offset pagination. Unsupported, empty, repeated, and malformed query parameters
are rejected with 400. Client ownership selectors are unsupported.

Example list (the UUID values below are illustrative):

```json
{
  "notifications": [
    {
      "id": "b08021f3-990c-4893-8b3b-5e48805f0001",
      "recipient_id": "b08021f3-990c-4893-8b3b-5e48805f0002",
      "type": "LESSON_REMINDER",
      "title": "Upcoming Class Reminder",
      "message": "Your Mathematics lesson with JSS 1A starts at 8:00 AM.",
      "timetable_entry_id": "b08021f3-990c-4893-8b3b-5e48805f0003",
      "lesson_date": "2026-10-28T00:00:00Z",
      "created_at": "2026-10-28T06:45:00Z"
    }
  ]
}
```

`id`, `recipient_id`, and `timetable_entry_id` are UUIDs. `type`, `title`, and
`message` are strings. `created_at` and optional `read_at` are RFC3339 instants.
The optional `lesson_date` is a PostgreSQL DATE serialized as an RFC3339 time;
use its YYYY-MM-DD component as the school calendar date, without converting it
to the browser timezone. Reminder times in message text use Africa/Lagos.

Unread notifications omit `read_at`; treat missing or null as unread:
`notification.read_at == null`. A read notification includes, for example,
`"read_at": "2026-10-28T06:46:00Z"`. Internal source revision data is not exposed.

Other responses:

```json
{"notifications": []}
```

```json
{"unread_count": 3}
```

```json
{"updated_count": 3}
```

Marking an owned notification read again returns 204 and preserves its original
read time. A missing notification and one owned by another user both return 404.
Mark-all only updates the authenticated teacher's unread notifications; a repeat
returns `{"updated_count":0}`.

Errors use `{"error":"message"}`. Status codes: 400 invalid UUID/query; 401
authentication failure; 403 role/inactive-account denial; 404 missing or unowned
notification; 405 unsupported method; 500 sanitized internal failure.

Poll unread count every 60 seconds while the page is visible and signed in.
Fetch the list when the bell opens. Refresh count/list after read operations and
when the page regains focus. Pause polling in background tabs, back off on 5xx or
network failures, and stop/re-authenticate on 401. Do not infer ownership from UI
state or submit recipient IDs. PATCH 204 responses must not be parsed as JSON.

## Reminder behavior

The worker runs at startup and every minute with a 30-second execution timeout.
Every run retries lessons starting within the next 15 minutes, strictly before
their start, on Monday–Friday in Africa/Lagos. The database unique index handles
deduplication across retries, restarts, and backend instances. Interruptions can
be recovered only while the lesson is still in that bounded window; lessons
already started are never replayed. Messages state actual start times rather
than claiming a fixed remaining duration.

The academic lifecycle service resolves the active session and active term under
its existing lock. Remembered terms are restored by lifecycle activation, never
by reminder reads. No active period is a normal no-op. Source activity, teacher
identity, weekday, lead time, and timetable revision are rechecked during SQL
insertion, with source row locks. Future messages are removed transactionally
when lesson details change or the academic period is deactivated. Deleting a
lesson cascades its notifications. Historical occurrences remain after edits.
There is no separate cancellation flag in the existing timetable model; deletion
is the supported removal operation.

## Deployment and checks

Migrations 021 and 022 were preserved. Apply new forward-only migration
`023_notification_reminder_integrity.sql` with the existing migration runner
before deploying the new binary. It repairs the timetable foreign key to cascade
and adds reminder guard/invalidation triggers. It does not rewrite existing
rows. Future lesson changes intentionally remove obsolete reminder messages.
Run migrations through one deployment process: the existing runner uses a
transaction per file but does not serialize concurrent migration runners.

From `backend/`, using a dedicated PostgreSQL test database with schema/extension
creation privileges:

```powershell
$env:GOCACHE = Join-Path $PWD '.go-cache'
$env:TEST_DATABASE_URL = 'postgres://USER:PASSWORD@localhost:5432/blueprint_test?sslmode=disable'
gofmt -w ./cmd ./internal ./routes
go vet ./...
go test ./... -count=1
go test -race ./internal/notification ./internal/worker ./internal/handler ./routes -count=1
```

Race detection requires CGO and a compatible C compiler on Windows. In this
environment the race command is blocked (`-race requires cgo`); GCC and Clang
are absent from PATH. Run it in configured CI/Linux or after configuring the
Windows Go C toolchain. No passing race result is claimed.
