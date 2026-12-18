import { useEffect, useState } from "react";
import {
  BarChart3, BookOpen, CalendarDays, Check, ChevronLeft,
  ChevronRight, Search, Sprout, X,
} from "lucide-react";
import {
  getStudentAttendanceOptions,
  getStudentAttendancePage,
  type StudentAttendancePage,
  type StudentAttendancePeriod,
} from "../../services/studentAttendanceService";
import { getStudentPeriod } from "../../services/studentDashboardService";
import {
  attendancePageNumbers, attendanceTermLabel,
  attendanceWeekday, formatAttendanceDate,
} from "./studentAttendanceUtils";
import "./StudentAttendance.css";

type TermChoice = StudentAttendancePeriod & { label: string };
type AttendanceRequest = { term: TermChoice; page: number; version: number };

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to load your attendance.";

export default function StudentAttendance() {
  const [terms, setTerms] = useState<TermChoice[] | null>(null);
  const [selection, setSelection] = useState("");
  const [notice, setNotice] = useState("");
  const [initialError, setInitialError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [request, setRequest] = useState<AttendanceRequest | null>(null);
  const [data, setData] = useState<{
    version: number;
    value: StudentAttendancePage;
  } | null>(null);
  const [failure, setFailure] = useState<{
    version: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function initialise() {
      try {
        const [options, active] = await Promise.all([
          getStudentAttendanceOptions(controller.signal),
          getStudentPeriod(controller.signal),
        ]);
        if (controller.signal.aborted) return;

        const choices: TermChoice[] = [...options.terms].reverse().flatMap((term) => {
          const session = options.sessions.find(
            (item) => item.id === term.academic_session_id,
          );
          return session ? [{
            academic_session_id: session.id,
            term_id: term.id,
            label: attendanceTermLabel(term.name, session.name),
          }] : [];
        });
        const activeChoice = active ? choices.find(
          (term) => term.term_id === active.term_id &&
            term.academic_session_id === active.academic_session_id,
        ) : undefined;
        const selected = activeChoice ?? choices[0];

        setTerms(choices);
        setSelection(selected?.term_id ?? "");
        setNotice(!active
          ? "No active academic period is configured. You can view your enrolled terms below."
          : !activeChoice
            ? "You are not enrolled in the active academic term. You can view your enrolled terms below."
            : "");
        if (selected) {
          setRequest({ term: selected, page: 1, version: 0 });
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) setInitialError(message(error));
      }
    }

    void initialise();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const current = request;

    async function load() {
      try {
        const value = await getStudentAttendancePage(
          current.term, current.page, controller.signal,
        );
        if (!controller.signal.aborted) {
          setData({ version: current.version, value });
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setFailure({ version: current.version, message: message(error) });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [request]);

  const result = data?.version === request?.version ? data?.value : null;
  const requestError = failure?.version === request?.version
    ? failure?.message : "";
  const initialLoading = terms === null && !initialError;
  const loading = initialLoading || Boolean(request && !result && !requestError);
  const summary = result?.summary;
  const page = result?.page ?? request?.page ?? 1;
  const totalPages = result ? Math.ceil(result.total / result.page_size) : 0;
  const start = result?.attendance.length
    ? (result.page - 1) * result.page_size + 1 : 0;
  const end = result ? start ? start + result.attendance.length - 1 : 0 : 0;

  function applyTerm() {
    const term = terms?.find((item) => item.term_id === selection);
    if (!term || loading) return;
    if (request?.term.term_id === term.term_id &&
        request.page === 1 && result && !requestError) return;
    setRequest((current) => ({
      term, page: 1, version: (current?.version ?? 0) + 1,
    }));
  }

  function changePage(next: number) {
    if (!request || loading || next < 1 || next > totalPages || next === page) return;
    setRequest({
      ...request, page: next, version: request.version + 1,
    });
  }

  function retryInitial() {
    setInitialError("");
    setTerms(null);
    setAttempt((value) => value + 1);
  }

  return (
    <main className="student-attendance" aria-busy={loading}>
      <section className="student-attendance__banner">
        <div>
          <h1>My Attendance</h1>
          <p>View your daily class attendance record for the selected term.</p>
        </div>
        <div className="student-attendance__illustration" aria-hidden="true">
          <BookOpen className="student-attendance__books" />
          <CalendarDays className="student-attendance__calendar" />
          <Sprout className="student-attendance__plant" />
        </div>
      </section>

      {notice && terms && <p className="student-attendance__notice">{notice}</p>}
      {initialError && (
        <div className="student-attendance__error" role="alert">
          <span>{initialError}</span>
          <button type="button" onClick={retryInitial}>Try again</button>
        </div>
      )}

      <div className="student-attendance__overview">
        <div className="student-attendance__card student-attendance__card--present">
          <span className="student-attendance__summary-icon"><Check aria-hidden="true" /></span>
          <div><span>Present Days</span><strong>{summary?.present_days ?? "—"}</strong></div>
        </div>
        <div className="student-attendance__card student-attendance__card--absent">
          <span className="student-attendance__summary-icon"><X aria-hidden="true" /></span>
          <div><span>Absent Days</span><strong>{summary?.absent_days ?? "—"}</strong></div>
        </div>
        <div className="student-attendance__card student-attendance__card--rate">
          <span className="student-attendance__summary-icon"><BarChart3 aria-hidden="true" /></span>
          <div>
            <span>Attendance Rate</span>
            <strong>{summary?.attendance_rate == null
              ? "—" : `${summary.attendance_rate.toFixed(1)}%`}</strong>
          </div>
        </div>
        <form className="student-attendance__term" onSubmit={(event) => {
          event.preventDefault();
          applyTerm();
        }}>
          <label htmlFor="student-attendance-term">Term</label>
          <div>
            <select id="student-attendance-term" value={selection}
              onChange={(event) => setSelection(event.target.value)}
              disabled={initialLoading || !terms?.length}>
              {!terms?.length && <option value="">No enrolled terms available</option>}
              {terms?.map((term) => (
                <option key={term.term_id} value={term.term_id}>{term.label}</option>
              ))}
            </select>
            <button type="submit" disabled={loading || !selection}>
              <Search size={17} aria-hidden="true" /> View
            </button>
          </div>
        </form>
      </div>

      <section className="student-attendance__records" aria-labelledby="attendance-records-title">
        <header>
          <span className="student-attendance__heading-icon">
            <CalendarDays aria-hidden="true" />
          </span>
          <div>
            <h2 id="attendance-records-title">Attendance Records</h2>
            <p>Your daily attendance for {request?.term.label ?? "the selected term"}.</p>
          </div>
        </header>

        {requestError && (
          <div className="student-attendance__error" role="alert">
            <span>{requestError}</span>
            <button type="button" onClick={() => {
              if (request) setRequest({ ...request, version: request.version + 1 });
            }}>Try again</button>
          </div>
        )}

        <div className="student-attendance__table-scroll">
          <table>
            <thead><tr>
              <th scope="col">S/N</th><th scope="col">Date</th>
              <th scope="col">Day</th><th scope="col">Status</th>
              <th scope="col">Remarks</th>
            </tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="student-attendance__state" role="status">
                  Loading attendance…
                </td></tr>
              ) : result?.attendance.length ? result.attendance.map((record, index) => (
                <tr key={record.id}>
                  <td>{start + index}</td>
                  <td><time dateTime={record.date}>{formatAttendanceDate(record.date)}</time></td>
                  <td>{attendanceWeekday(record.date)}</td>
                  <td>
                    {record.status === "PRESENT" || record.status === "ABSENT" ? (
                      <span className={`student-attendance__badge student-attendance__badge--${
                        record.status === "PRESENT" ? "present" : "absent"
                      }`}>
                        {record.status === "PRESENT"
                          ? <Check size={13} aria-hidden="true" />
                          : <X size={13} aria-hidden="true" />}
                        {record.status === "PRESENT" ? "Present" : "Absent"}
                      </span>
                    ) : record.status}
                  </td>
                  <td>—</td>
                </tr>
              )) : (
                <tr><td colSpan={5} className="student-attendance__state">
                  {initialError || requestError
                    ? "Attendance could not be loaded."
                    : terms?.length === 0
                      ? "You are not enrolled in any academic terms."
                      : "No attendance records are available for the selected term."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        {result && (
          <footer className="student-attendance__footer">
            <p aria-live="polite">Showing {start}–{end} of {result.total} records</p>
            {totalPages > 0 && (
              <nav aria-label="Attendance pagination">
                <button type="button" disabled={loading || page <= 1}
                  onClick={() => changePage(page - 1)}>
                  <ChevronLeft size={16} aria-hidden="true" /> Previous
                </button>
                {attendancePageNumbers(page, totalPages).map((number, index) =>
                  number === "ellipsis" ? (
                    <span key={`ellipsis-${index}`} aria-hidden="true">…</span>
                  ) : (
                    <button key={number} type="button"
                      aria-label={`Page ${number}`}
                      aria-current={number === page ? "page" : undefined}
                      disabled={loading}
                      onClick={() => changePage(number)}>{number}</button>
                  ),
                )}
                <button type="button" disabled={loading || page >= totalPages}
                  onClick={() => changePage(page + 1)}>
                  Next <ChevronRight size={16} aria-hidden="true" />
                </button>
              </nav>
            )}
          </footer>
        )}
      </section>
    </main>
  );
}
