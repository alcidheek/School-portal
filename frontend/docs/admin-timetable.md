# Administrator timetable completion

## Changed files

| File | Change or purpose |
|---|---|
| `src/pages/admin/Timetable.tsx` | Connected academic filters, data loading/retry, real weekly/list views, selection, CRUD actions, and summaries |
| `src/pages/admin/Timetable.css` | Extended the existing navy/blue styles for lesson cards, list rows, responsive forms, dialogs, feedback, and focus indicators |
| `src/services/timetableService.ts` | Added a typed reader for the existing class-term configuration endpoint; retained the existing timetable CRUD API functions |
| `src/pages/admin/useTimetableTerms.ts` (new) | Shared session-scoped term loading with response-order protection and defaults |
| `src/pages/admin/TimetableLessonDialog.tsx` (new) | Add/Edit form, assignment eligibility, validation, pending state, and keyboard-accessible modal shared with Delete confirmation |
| `tests/timetable.test.mjs` (new) | Real React interaction tests using the existing Node/jsdom conventions and a mocked HTTP boundary |
| `docs/admin-timetable.md` (new) | This implementation and verification report |

The pre-existing route and sidebar timetable entries in App.tsx and
AdminSidebar.tsx were inspected and retained without additional changes. No
backend code, authentication code, dependencies, or unrelated frontend files
were changed in this task.

## Functional behavior

- Sessions, terms, classes, users, and lessons come from existing APIs.
- Active session and active term are defaults. With no active session, the first
  existing session is selected, matching the academic-management page. With no
  active term, the first existing term in FIRST/SECOND/THIRD order is selected.
  The backend does not expose the remembered-term pointer; browsing never
  activates a remembered/historical term or changes lifecycle state.
- Session changes clear the selected term and class. Result keys and effect
  cleanup prevent late options, timetable, or eligibility responses from being
  applied to a newer selection. Loading, empty, failure, and retry states exist.
- Add is enabled once session, term, and class are available. Add/Edit forms can
  change their academic context and show offered subjects with active assigned
  teachers only. Eligibility comes from the same class-term configuration API
  used by Teacher Assignments; the backend remains authoritative for conflicts.
- Required fields and increasing start/end times are validated. Times retain
  seconds. Edit preserves valid unchanged IDs and times. Save and Cancel are
  disabled during submission, and duplicate mutations are guarded.
- Delete requires confirmation identifying the lesson, teacher, class, weekday,
  and times. It waits for server success before removing anything; failures keep
  the existing lesson and display the API error.
- Success closes the modal, uses the existing Toast component, reloads lessons,
  and recomputes the grid/list and summaries. If the form moved the lesson to a
  different context, the page follows that saved context.
- The weekly table contains Monday–Friday columns and rows built from actual
  lesson intervals. It makes no 40-minute-period or break assumptions. Row
  heights are not proportional to durations; every card shows the exact range.
  Horizontal scrolling preserves readability on small screens.
- Week cards and subject links select the side-panel details/actions. List View
  contains day, start, end, subject, teacher, class, Edit, and Delete.
- Summary cards use lesson count, distinct subject IDs, distinct teacher IDs,
  and the selected class's real name. Loading a new selection hides stale totals.
- Existing JWT handling and session-invalidation events are preserved. There is
  no production fixture/mock data and no new UI library.

## Integrated endpoints

All paths below use the existing `http://localhost:8080` API base and the existing
authenticated request helpers. The page is already inside the ADMIN role guard.

| Method | Endpoint | Use |
|---|---|---|
| GET | `/api/v1/admin/academic-sessions` | Session choices/default |
| GET | `/api/v1/admin/academic-sessions/{id}/terms` | Session-owned term choices/default |
| GET | `/api/v1/admin/classes` | Class choices |
| GET | `/api/v1/admin/users` | Teacher display names and active-account eligibility |
| GET | `/api/v1/admin/classes/{id}/term-configuration?academic_session_id=…&term_id=…` | Offered subjects and exact assigned teachers |
| GET | `/api/v1/admin/timetable?academic_session_id=…&term_id=…&class_id=…` | Current timetable selection |
| POST | `/api/v1/admin/timetable` | Add a lesson |
| PATCH | `/api/v1/admin/timetable/{id}` | Edit a lesson |
| DELETE | `/api/v1/admin/timetable/{id}` | Delete a lesson; accepts empty 204 response |

Timetable listing uses the verified `{ "timetable": [...] }` response. Create and
update send only the writable session/term/class/subject/teacher UUIDs, weekday
1–5, and school-local start/end strings. Backend errors are displayed through
the existing safe response parser. Backend details omit teacher names, so the
page resolves them from users rather than assuming a nonexistent response field.

## Verification results

Executed on the supplied Windows environment using `npm.cmd` because PowerShell
blocks the npm.ps1 launcher. No execution policy was changed.

- Timetable tests: **17 passed, 0 failed**. Covers filter dependencies/defaults,
  loading, real interval rendering, distinct summaries, Week/List switching,
  Add/Edit/Delete, second precision, eligibility, conflict errors, disabled
  submission controls, failed-deletion retention, unauthorized responses,
  out-of-order term/schedule/eligibility responses, empty terms, retry, form
  context changes, and Escape/focus restoration.
- Scoped ESLint on the four timetable TS/TSX files: **passed**.
- Scoped TypeScript check, including unused-local/parameter checks: **passed**.
- Direct Vite production bundling: **passed**. A separate whole-app type check
  with only unused-symbol checks disabled also passed; this is not a replacement
  for the failing normal build below.
- `npm run build`: **failed on three existing unused declarations** in untouched
  files: AdminDashboard.tsx (`subjects`), StudentEnrollment.tsx
  (`eligibleForFinalization`), ResultWorkflow.tsx (`BatchStatus`). No timetable
  TypeScript errors were reported.
- `npm run lint`: **14 existing errors and 1 warning** in untouched files
  (AdminLayout, AdminDashboard, Attendance, StudentEnrollment, Subjects,
  TeacherAssignment, ResultWorkflow). No timetable lint diagnostics.
- `npm test`: **84 tests, 72 passed, 12 failed**. All 17 timetable tests pass.
  Existing failures are three account-security tests, three admin result-workflow
  tests, and six class/term configuration tests. Those source/test files are
  unchanged; the failures were not hidden or removed.

Reproduce the focused checks from `frontend/`:

```powershell
node --test tests/timetable.test.mjs
node node_modules/eslint/bin/eslint.js src/pages/admin/Timetable.tsx src/pages/admin/TimetableLessonDialog.tsx src/pages/admin/useTimetableTerms.ts src/services/timetableService.ts
node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --target es2023 --module esnext --moduleResolution bundler --allowImportingTsExtensions --jsx react-jsx --types vite/client --skipLibCheck --noUnusedLocals --noUnusedParameters src/pages/admin/Timetable.tsx src/pages/admin/TimetableLessonDialog.tsx src/pages/admin/useTimetableTerms.ts src/services/timetableService.ts
```

Add, Edit, Delete, filters, Week View, List View, and summary cards are functional
under real-component HTTP-boundary tests. A browser session against a live school
backend was not exercised. Deployment still needs the existing timetable backend
and migrations, configured class subjects/teacher assignments, and resolution of
the unrelated project-wide build/lint/test failures. No branch was pushed or merged.
