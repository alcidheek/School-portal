import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  UsersRound,
} from "lucide-react";

import {
  getTeacherAttendance,
  getTeacherAttendanceClasses,
  getTeacherAttendanceHistory,
  getTeacherAttendanceRoster,
  submitTeacherAttendance,
  type AttendanceHistoryEntry,
  type AttendanceRecord,
  type AttendanceRosterStudent,
  type AttendanceStatus,
  type TeacherAttendanceClass,
} from "../../services/attendanceService";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import "./TeacherAttendance.css";

function schoolToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function isWeekday(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day >= 1 && day <= 5;
}

function validateDate(
  date: string,
  period: TeacherAcademicPeriod
): string {
  if (!date) return "Choose an attendance date.";
  if (date < period.term_start_date || date > period.term_end_date) {
    return "Choose a date within the active term.";
  }
  if (date > schoolToday()) {
    return "Future attendance dates are not allowed.";
  }
  if (!isWeekday(date)) {
    return "Attendance can only be submitted for Monday through Friday.";
  }
  return "";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function formatTermName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) {
    return "Active term";
  }

  return name
    .toLowerCase()
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

function marksFromRecords(records: AttendanceRecord[]): Record<string, AttendanceStatus> {
  return Object.fromEntries(
    records.map((record) => [record.student_id, record.status])
  );
}

function TeacherAttendance() {
  const [period, setPeriod] = useState<TeacherAcademicPeriod | null>(null);
  const [classes, setClasses] = useState<TeacherAttendanceClass[]>([]);
  const [selectedClassID, setSelectedClassID] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [students, setStudents] = useState<AttendanceRosterStudent[]>([]);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [savedRecords, setSavedRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceHistoryEntry[]>([]);
  const [loadingPeriod, setLoadingPeriod] = useState(true);
  const [loadingDay, setLoadingDay] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [historyRefreshVersion, setHistoryRefreshVersion] = useState(0);
  const [noActivePeriod, setNoActivePeriod] = useState(false);
  const [rosterLoadFailed, setRosterLoadFailed] = useState(false);
  const [attendanceLoadFailed, setAttendanceLoadFailed] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadPeriodAndClasses() {
      setLoadingPeriod(true);
      setError("");
      setNoActivePeriod(false);
      try {
        const activePeriod = await getTeacherActivePeriod();
        if (cancelled) return;
        setPeriod(activePeriod);

        const assignedClasses = await getTeacherAttendanceClasses(activePeriod);
        if (cancelled) return;
        setClasses(assignedClasses);
        setSelectedClassID(assignedClasses[0]?.id ?? "");

        const today = schoolToday();
        if (
          today >= activePeriod.term_start_date &&
          today <= activePeriod.term_end_date &&
          isWeekday(today)
        ) {
          setSelectedDate(today);
        }
      } catch (loadError) {
        if (cancelled) return;
        const message = getErrorMessage(loadError);
        if (message.toLowerCase().includes("active academic period not found")) {
          setNoActivePeriod(true);
          setPeriod(null);
          setClasses([]);
          setSelectedClassID("");
        } else {
          setError(message);
        }
      } finally {
        if (!cancelled) setLoadingPeriod(false);
      }
    }

    void loadPeriodAndClasses();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!period || !selectedClassID || !selectedDate) {
      return;
    }

    const activePeriod = period;
    const dateError = validateDate(selectedDate, activePeriod);
    if (dateError) {
      return;
    }

    async function loadSelectedDay() {
      setLoadingDay(true);
      setError("");
      try {
        const [rosterResult, recordsResult] = await Promise.allSettled([
          getTeacherAttendanceRoster(selectedClassID, activePeriod),
          getTeacherAttendance(selectedClassID, activePeriod, selectedDate),
        ]);
        if (cancelled) return;
        const rosterFailed = rosterResult.status === "rejected";
        const recordsFailed = recordsResult.status === "rejected";
        setRosterLoadFailed(rosterFailed);
        setAttendanceLoadFailed(recordsFailed);
        setStudents(rosterFailed ? [] : rosterResult.value);
        setSavedRecords(recordsFailed ? [] : recordsResult.value);
        setMarks(recordsFailed ? {} : marksFromRecords(recordsResult.value));

        const failures = [
          rosterFailed && `Unable to load the student roster: ${getErrorMessage(rosterResult.reason)}`,
          recordsFailed && `Unable to check saved attendance: ${getErrorMessage(recordsResult.reason)}`,
        ].filter(Boolean);
        if (failures.length) {
          setError(failures.join(" "));
        }
      } finally {
        if (!cancelled) setLoadingDay(false);
      }
    }

    void loadSelectedDay();
    return () => {
      cancelled = true;
    };
  }, [period, selectedClassID, selectedDate, refreshVersion]);

  useEffect(() => {
    let cancelled = false;

    if (!period || !selectedClassID) {
      return;
    }

    const activePeriod = period;

    async function loadAttendanceHistory() {
      setLoadingHistory(true);
      setHistoryError("");
      try {
        const history = await getTeacherAttendanceHistory(selectedClassID, activePeriod);
        if (cancelled) return;
        setAttendanceHistory(history);
      } catch (historyLoadError) {
        if (cancelled) return;
        setAttendanceHistory([]);
        setHistoryError(getErrorMessage(historyLoadError));
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    }

    void loadAttendanceHistory();
    return () => {
      cancelled = true;
    };
  }, [period, selectedClassID, historyRefreshVersion]);

  const presentCount = useMemo(
    () => students.filter((student) => marks[student.id] === "PRESENT").length,
    [students, marks]
  );
  const absentCount = useMemo(
    () => students.filter((student) => marks[student.id] === "ABSENT").length,
    [students, marks]
  );
  const unmarkedCount = students.length - presentCount - absentCount;
  const isReadOnly = savedRecords.length > 0;
  const today = schoolToday();
  const dateMaximum = period
    ? period.term_end_date < today
      ? period.term_end_date
      : today
    : undefined;
  const dateError = period && selectedDate ? validateDate(selectedDate, period) : "";

  function setStudentStatus(studentID: string, status: AttendanceStatus) {
    setMarks((current) => ({ ...current, [studentID]: status }));
    setError("");
    setSuccess("");
  }

  async function handleSubmit() {
    if (!period || !selectedClassID || !selectedDate || unmarkedCount > 0 || isReadOnly) {
      return;
    }
    if (!window.confirm(`Submit attendance for ${selectedDate}? Submitted records cannot be changed.`)) {
      return;
    }

    setSubmitting(true);
    setError("");
    setSuccess("");
    try {
      const submitted = await submitTeacherAttendance({
        class_id: selectedClassID,
        academic_session_id: period.academic_session_id,
        term_id: period.term_id,
        date: selectedDate,
        students: students.map((student) => ({
          student_id: student.id,
          status: marks[student.id],
        })),
      });
      setSavedRecords(submitted);
      setMarks(marksFromRecords(submitted));
      setSuccess("Attendance submitted successfully.");
      setHistoryRefreshVersion((version) => version + 1);
      try {
        const refreshed = await getTeacherAttendance(
          selectedClassID,
          period,
          selectedDate
        );
        setSavedRecords(refreshed.length ? refreshed : submitted);
        setMarks(marksFromRecords(refreshed.length ? refreshed : submitted));
      } catch {
        // The successful POST response is sufficient to keep this date read-only.
      }
    } catch (submitError) {
      const message = getErrorMessage(submitError);
      if (message.toLowerCase().includes("already exists")) {
        setError("Attendance already exists for this date. Reload the date to view the saved records.");
        setRefreshVersion((version) => version + 1);
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="teacher-attendance">
      <header className="teacher-attendance__header">
        <div className="teacher-attendance__heading">
          <span className="teacher-attendance__icon" aria-hidden="true">
            <ClipboardCheck size={21} />
          </span>
          <div>
            <h1>Attendance</h1>
            <p>Mark and manage daily attendance for your assigned class.</p>
          </div>
        </div>
        <button
          type="button"
          className="teacher-attendance__secondary"
          onClick={() => setRefreshVersion((version) => version + 1)}
          disabled={!selectedClassID || !selectedDate || loadingDay || submitting}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </header>

      {period && (
        <section className="teacher-attendance__period" aria-label="Active academic period">
          <CalendarDays size={18} aria-hidden="true" />
          <span>
            {period.academic_session_name || "Active academic session"} ·{" "}
            {formatTermName(period.term_name)}
          </span>
          <small>
            {period.term_start_date} to {period.term_end_date}
          </small>
        </section>
      )}

      <section className="teacher-attendance__panel">
        <div className="teacher-attendance__selectors">
          <label>
            Class
            <select
              value={selectedClassID}
              disabled={loadingPeriod || classes.length === 0}
              onChange={(event) => {
                setSelectedClassID(event.target.value);
                setStudents([]);
                setMarks({});
                setSavedRecords([]);
                setAttendanceHistory([]);
                setHistoryError("");
                setLoadingDay(false);
                setRosterLoadFailed(false);
                setAttendanceLoadFailed(false);
                setError("");
                setSuccess("");
              }}
            >
              <option value="">Select an assigned class</option>
              {classes.map((schoolClass) => (
                <option key={schoolClass.id} value={schoolClass.id}>
                  {schoolClass.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Attendance date
            <input
              type="date"
              value={selectedDate}
              min={period?.term_start_date}
              max={dateMaximum}
              disabled={!period || !selectedClassID || loadingPeriod || submitting}
              onChange={(event) => {
                setSelectedDate(event.target.value);
                setStudents([]);
                setMarks({});
                setSavedRecords([]);
                setLoadingDay(false);
                setRosterLoadFailed(false);
                setAttendanceLoadFailed(false);
                setError("");
                setSuccess("");
              }}
            />
          </label>
        </div>

        {loadingPeriod && <p className="teacher-attendance__state">Loading active academic period…</p>}
        {!loadingPeriod && noActivePeriod && (
          <p className="teacher-attendance__state" role="status">
            No active academic period is configured. Attendance is unavailable.
          </p>
        )}
        {!loadingPeriod && period && classes.length === 0 && (
          <p className="teacher-attendance__state" role="status">
            No classes are assigned to you as Class Teacher for the active period.
          </p>
        )}
        {dateError && <p className="teacher-attendance__error" role="alert">{dateError}</p>}
        {error && <p className="teacher-attendance__error" role="alert">{error}</p>}
        {success && <p className="teacher-attendance__success" role="status">{success}</p>}

        {selectedClassID && selectedDate && !dateError && (
          <>
            <div className="teacher-attendance__overview" aria-label="Attendance overview">
              <div><span>Total students</span><strong>{students.length}</strong></div>
              <div><span>Present</span><strong>{presentCount}</strong></div>
              <div><span>Absent</span><strong>{absentCount}</strong></div>
              <div><span>Unmarked</span><strong>{unmarkedCount}</strong></div>
            </div>

            {isReadOnly && (
              <p className="teacher-attendance__saved" role="status">
                <CheckCircle2 size={17} /> Attendance for this date is already submitted and is view-only.
              </p>
            )}

            <div className="teacher-attendance__table-wrap">
              <table className="teacher-attendance__table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Admission number</th>
                    <th>Status</th>
                    <th>Mark attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingDay ? (
                    <tr><td colSpan={4} className="teacher-attendance__empty">Loading class roster…</td></tr>
                  ) : rosterLoadFailed ? (
                    <tr><td colSpan={4} className="teacher-attendance__empty">The student roster could not be loaded. Use Refresh to try again.</td></tr>
                  ) : students.length === 0 ? (
                    <tr><td colSpan={4} className="teacher-attendance__empty">No students are enrolled in this class for the active period.</td></tr>
                  ) : students.map((student) => (
                    <tr key={student.id}>
                      <td>{student.name}</td>
                      <td>{student.admission_number || "—"}</td>
                      <td>
                        <span className={`teacher-attendance__status ${marks[student.id]?.toLowerCase() ?? "unmarked"}`}>
                          {marks[student.id] ?? "UNMARKED"}
                        </span>
                      </td>
                      <td>
                        <div className="teacher-attendance__mark-actions">
                          <button
                            type="button"
                            className={marks[student.id] === "PRESENT" ? "selected present" : "present"}
                            aria-pressed={marks[student.id] === "PRESENT"}
                            disabled={isReadOnly || loadingDay || submitting || rosterLoadFailed || attendanceLoadFailed}
                            onClick={() => setStudentStatus(student.id, "PRESENT")}
                          >Present</button>
                          <button
                            type="button"
                            className={marks[student.id] === "ABSENT" ? "selected absent" : "absent"}
                            aria-pressed={marks[student.id] === "ABSENT"}
                            disabled={isReadOnly || loadingDay || submitting || rosterLoadFailed || attendanceLoadFailed}
                            onClick={() => setStudentStatus(student.id, "ABSENT")}
                          >Absent</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <footer className="teacher-attendance__footer">
              <span><UsersRound size={16} /> {unmarkedCount ? `${unmarkedCount} student${unmarkedCount === 1 ? "" : "s"} still need a status.` : `${students.length} students in this class.`}</span>
              <button
                type="button"
                className="teacher-attendance__primary"
                disabled={loadingDay || submitting || isReadOnly || students.length === 0 || unmarkedCount > 0 || Boolean(dateError) || rosterLoadFailed || attendanceLoadFailed}
                onClick={() => void handleSubmit()}
              >
                {submitting ? "Submitting…" : "Submit Attendance"}
              </button>
            </footer>
          </>
        )}
      </section>

      <section className="teacher-attendance__history" aria-label="Attendance history">
        <div className="teacher-attendance__history-heading">
          <div>
            <h2>Attendance History</h2>
            <p>Previously submitted attendance for the selected class and active term.</p>
          </div>
          {selectedClassID && attendanceHistory.length > 0 && (
            <span>{attendanceHistory.length} submission{attendanceHistory.length === 1 ? "" : "s"}</span>
          )}
        </div>

        {loadingPeriod ? (
          <p className="teacher-attendance__history-state" role="status">Loading active period and attendance history…</p>
        ) : loadingHistory ? (
          <p className="teacher-attendance__history-state" role="status">Loading attendance history…</p>
        ) : historyError ? (
          <p className="teacher-attendance__history-error" role="alert">{historyError}</p>
        ) : !loadingPeriod && noActivePeriod ? (
          <p className="teacher-attendance__history-state" role="status">No active academic period is configured.</p>
        ) : period && classes.length === 0 ? (
          <p className="teacher-attendance__history-state" role="status">No classes are assigned to you as Class Teacher for the active period.</p>
        ) : period && !selectedClassID ? (
          <p className="teacher-attendance__history-state" role="status">Select a class to view its attendance history.</p>
        ) : !loadingPeriod && period && selectedClassID && attendanceHistory.length === 0 ? (
          <p className="teacher-attendance__history-state" role="status">No attendance has been submitted for this class during the active term.</p>
        ) : null}

        {attendanceHistory.length > 0 && !loadingHistory && !historyError && (
          <div className="teacher-attendance__history-table-wrap">
            <table className="teacher-attendance__history-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Present</th>
                  <th>Absent</th>
                  <th>View</th>
                </tr>
              </thead>
              <tbody>
                {attendanceHistory.map((entry) => (
                  <tr key={entry.date}>
                    <td>{entry.date}</td>
                    <td>{entry.present}</td>
                    <td>{entry.absent}</td>
                    <td>
                      <button
                        type="button"
                        className="teacher-attendance__history-view"
                        aria-label={`View attendance for ${entry.date}`}
                        onClick={() => {
                          if (entry.date === selectedDate) {
                            setRefreshVersion((version) => version + 1);
                            return;
                          }
                          setSelectedDate(entry.date);
                          setStudents([]);
                          setMarks({});
                          setSavedRecords([]);
                          setLoadingDay(false);
                          setRosterLoadFailed(false);
                          setAttendanceLoadFailed(false);
                          setError("");
                          setSuccess("");
                        }}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

export default TeacherAttendance;
