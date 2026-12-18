
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FileCheck2,
  GraduationCap,
  Layers,
  Search,
  Send,
  XCircle,
} from "lucide-react";

import { getClasses } from "../../services/adminService.ts";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";

import {
  periodQuery,
  resultRequest,
  type Options,
  type Period,
  type Reference,
  type Review,
  type Score,
} from "../../services/resultService.ts";

import "./Results.css";

const PAGE_SIZE = 6;
const TEACHER_PAGE_SIZE = 10;
const HISTORY_PAGE_SIZE = 5;

type TeacherScoreInput = { ca: string; exam: string };

function formatDate(value?: string | null): string {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatStatus(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatTeacherBatchStatus(status: string): string {
  if (status === "submitted") return "Submitted";
  if (status === "rejected") return "Returned for Correction";
  if (status === "approved") return "Approved";
  return "Draft (Not Submitted)";
}

function previewGrade(total: number): string {
  if (total >= 70) return "A";
  if (total >= 60) return "B";
  if (total >= 50) return "C";
  if (total >= 45) return "D";
  if (total >= 40) return "E";
  return "F";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Unable to process results.";
}

/* =========================================
   TEACHER SCORE TABLE ROW
========================================= */

function ScoreRow({
  student,
  score,
  number,
  admissionNumber,
  values,
  disabled,
  onChange,
}: {
  student: Reference;
  score?: Score;
  number: number;
  admissionNumber: string;
  values: TeacherScoreInput;
  disabled: boolean;
  onChange: (studentID: string, field: keyof TeacherScoreInput, value: string) => void;
}) {
  const ca = values.ca;
  const exam = values.exam;
  const validInputs = ca !== "" && exam !== "" &&
    Number.isFinite(Number(ca)) && Number.isFinite(Number(exam)) &&
    Number(ca) >= 0 && Number(ca) <= 40 && Number(exam) >= 0 && Number(exam) <= 60;
  const previewTotal = validInputs
    ? Math.round((Number(ca) + Number(exam)) * 100) / 100
    : null;

  return (
    <tr>
      <td>{number}</td>
      <td>{admissionNumber || "—"}</td>
      <td>{student.name}</td>
      <td>
        <input
          aria-label={`CA for ${student.name}`}
          type="number"
          min="0"
          max="40"
          step="0.01"
          disabled={disabled}
          value={ca}
          onChange={(event) => onChange(student.id, "ca", event.target.value)}
        />
      </td>
      <td>
        <input
          aria-label={`Exam for ${student.name}`}
          type="number"
          min="0"
          max="60"
          step="0.01"
          disabled={disabled}
          value={exam}
          onChange={(event) => onChange(student.id, "exam", event.target.value)}
        />
      </td>
      <td>{previewTotal ?? score?.total_score ?? "—"}</td>
      <td>{previewTotal === null ? score?.grade ?? "—" : previewGrade(previewTotal)}</td>
    </tr>
  );
}

/* =========================================
   RESULTS WORKFLOW
========================================= */

function ResultWorkflow({
  teacher = false,
}: {
  teacher?: boolean;
}) {
  const role = teacher ? "teacher" : "admin";

  const [options, setOptions] = useState<Options>({
    sessions: [],
    terms: [],
    assignments: [],
  });

  const [classes, setClasses] = useState<Reference[]>([]);

  const [sessionID, setSessionID] = useState("");
  const [classID, setClassID] = useState("");
  const [subjectID, setSubjectID] = useState("");
  const [termID, setTermID] = useState("");
  const [activePeriod, setActivePeriod] = useState<TeacherAcademicPeriod | null>(null);
  const [periodError, setPeriodError] = useState("");
  const [scoreInputs, setScoreInputs] = useState<Record<string, TeacherScoreInput>>({});
  const [teacherPage, setTeacherPage] = useState(1);

  const [review, setReview] = useState<Review | null>(null);

  const [reason, setReason] =
    useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Admin-only interface state.
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [subjectFilter, setSubjectFilter] = useState("all");

  const [selectedBatchSubjectID, setSelectedBatchSubjectID] =
    useState("");

  const [currentPage, setCurrentPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);

  const pending = useRef(false);

  /* =========================================
     LOAD RESULT OPTIONS
  ========================================= */

  useEffect(() => {
    let active = true;

    async function loadOptions() {
      setLoadingOptions(true);

      try {
        const [resultOptions, classRecords, teacherPeriod] =
          await Promise.all([
            resultRequest<Options>(
              `${role}/result-options`
            ),
            teacher
              ? Promise.resolve([])
              : getClasses(),
            teacher ? getTeacherActivePeriod() : Promise.resolve(null),
          ]);

        if (!active) return;

        setOptions(resultOptions);
        setClasses(classRecords);
        if (teacher) {
          setActivePeriod(teacherPeriod);
          setSessionID(teacherPeriod?.academic_session_id ?? "");
          setTermID(teacherPeriod?.term_id ?? "");
          setPeriodError(teacherPeriod ? "" : "There is no active academic session and term.");
        }
      } catch (requestError) {
        if (active) {
          setError(getErrorMessage(requestError));
        }
      } finally {
        if (active) {
          setLoadingOptions(false);
        }
      }
    }

    void loadOptions();

    return () => {
      active = false;
    };
  }, [role, teacher]);

  /* =========================================
     SELECTED ACADEMIC PERIOD
  ========================================= */

  const period: Period = {
    class_id: classID,
    academic_session_id: teacher ? activePeriod?.academic_session_id ?? "" : sessionID,
    term_id: teacher ? activePeriod?.term_id ?? "" : termID,
    ...(teacher ? { subject_id: subjectID } : {}),
  };

  const assignments = options.assignments.filter(
    (assignment) =>
      assignment.academic_session_id === (teacher ? activePeriod?.academic_session_id : sessionID) &&
      assignment.term_id === (teacher ? activePeriod?.term_id : termID)
  );

  const teacherClasses = Array.from(
    new Map(assignments.map((assignment) => [assignment.class_id, {
      id: assignment.class_id,
      name: assignment.class_name,
    }])).values()
  );
  const teacherSubjects = assignments.filter((assignment) => assignment.class_id === classID);

  const availableTerms = options.terms.filter(
    (term) =>
      term.academic_session_id === sessionID
  );

  const selectedSession = options.sessions.find(
    (session) => session.id === sessionID
  );

  const selectedClass = classes.find(
    (schoolClass) => schoolClass.id === classID
  );

  const selectedTerm = options.terms.find(
    (term) => term.id === termID
  );

  /* =========================================
     RESET AND RELOAD
  ========================================= */

  function reset() {
    setReview(null);
    setError("");
    setMessage("");
    setReason({});
    setSearch("");
    setStatusFilter("all");
    setSubjectFilter("all");
    setSelectedBatchSubjectID("");
    setCurrentPage(1);
    setHistoryPage(1);
    setTeacherPage(1);
    setScoreInputs({});
  }

  async function load() {
    const response = await resultRequest<Review>(
      `${role}/result-batches?${periodQuery(period)}`
    );

    setReview(response);

    if (teacher) {
      setScoreInputs((previous) => {
        const next = { ...previous };
        for (const student of response.students) {
          if (next[student.id]) continue;
          const score = response.results.find(
            (item) => item.student.id === student.id && item.subject.id === subjectID
          );
          next[student.id] = {
            ca: score ? String(score.ca_score) : "",
            exam: score ? String(score.exam_score) : "",
          };
        }
        return next;
      });
    }

    if (!teacher) {
      setSelectedBatchSubjectID((previousSubjectID) => {
        const subjectStillExists = response.batches.some(
          (batch) =>
            batch.subject_id === previousSubjectID
        );

        return subjectStillExists
          ? previousSubjectID
          : response.batches[0]?.subject_id ?? "";
      });
    }
  }

  async function run(
    operation: () => Promise<void>,
    success = ""
  ) {
    if (pending.current) return;

    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");

    try {
      await operation();
      setMessage(success);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /* =========================================
     TEACHER SCORE OPERATIONS
  ========================================= */

  function setTeacherScore(studentID: string, field: keyof TeacherScoreInput, value: string) {
    setScoreInputs((previous) => ({
      ...previous,
      [studentID]: { ...(previous[studentID] ?? { ca: "", exam: "" }), [field]: value },
    }));
  }

  function validatedTeacherScores(requireAll: boolean) {
    if (!review || review.students.length === 0) throw new Error("No enrolled students are available.");
    const entries: { studentID: string; ca: number; exam: number }[] = [];
    for (const student of review.students) {
      const input = scoreInputs[student.id] ?? { ca: "", exam: "" };
      if (!input.ca.trim() && !input.exam.trim()) {
        if (requireAll) throw new Error(`Enter both scores for ${student.name} before submitting.`);
        continue;
      }
      if (!input.ca.trim() || !input.exam.trim()) throw new Error(`Enter both scores for ${student.name}.`);
      const ca = Number(input.ca);
      const exam = Number(input.exam);
      if (!Number.isFinite(ca) || ca < 0 || ca > 40 || !Number.isFinite(exam) || exam < 0 || exam > 60) {
        throw new Error(`Scores for ${student.name} must be CA 0–40 and Exam 0–60.`);
      }
      if (!/^\d+(\.\d{1,2})?$/.test(input.ca) || !/^\d+(\.\d{1,2})?$/.test(input.exam)) {
        throw new Error(`Scores for ${student.name} can have at most two decimal places.`);
      }
      entries.push({ studentID: student.id, ca, exam });
    }
    if (!entries.length) throw new Error("Enter at least one complete student score before saving.");
    return entries;
  }

  async function persistTeacherScores(
    entries: { studentID: string; ca: number; exam: number }[],
    latestReview: Review
  ) {
    for (const entry of entries) {
      const existing = latestReview.results.find(
        (score) => score.student.id === entry.studentID && score.subject.id === subjectID
      );
      await resultRequest(
        `teacher/results${existing ? `/${existing.id}` : ""}`,
        existing ? "PATCH" : "POST",
        { ...period, student_id: entry.studentID, ca_score: entry.ca, exam_score: entry.exam }
      );
    }
  }

  async function saveDraft() {
    let entries: { studentID: string; ca: number; exam: number }[];
    try { entries = validatedTeacherScores(false); }
    catch (validationError) { setError(getErrorMessage(validationError)); return; }
    await run(async () => {
      try {
        const latestReview = await resultRequest<Review>(
          `teacher/result-batches?${periodQuery(period)}`
        );
        await persistTeacherScores(entries, latestReview);
        await load();
      } catch (saveError) {
        try { await load(); } catch { /* Keep entered values for a safe retry. */ }
        throw new Error(`Some scores may have been saved, but draft saving did not complete. ${getErrorMessage(saveError)}`, { cause: saveError });
      }
    }, "Draft saved.");
  }

  async function submitTeacherResults() {
    let entries: { studentID: string; ca: number; exam: number }[];
    try { entries = validatedTeacherScores(true); }
    catch (validationError) { setError(getErrorMessage(validationError)); return; }
    if (!window.confirm("Submit the completed subject results for Class Teacher review? You can no longer edit them unless they are returned for correction.")) return;
    await run(async () => {
      try {
        const latestReview = await resultRequest<Review>(
          `teacher/result-batches?${periodQuery(period)}`
        );
        await persistTeacherScores(entries, latestReview);
        const submitted = await resultRequest<{ status: string }>(
          "teacher/result-batches/submit", "POST", { ...period, subject_id: subjectID }
        );
        if (submitted.status !== "submitted") throw new Error("The server did not confirm submission.");
        await load();
      } catch (submitError) {
        try { await load(); } catch { /* Keep entered values for correction or retry. */ }
        throw new Error(`Scores may have been saved, but submission was not confirmed. ${getErrorMessage(submitError)}`, { cause: submitError });
      }
    }, "Results submitted for Class Teacher review.");
  }

  /* =========================================
     SUBJECT BATCH TRANSITIONS
  ========================================= */

  async function transition(
    action: "approve" | "reject",
    subject = subjectID
  ) {
    if (
      action === "reject" &&
      !(reason[subject] ?? "").trim()
    ) {
      setError("A rejection reason is required.");
      return;
    }

    await run(async () => {
      await resultRequest(
        `admin/result-batches/${action}`,
        "POST",
        {
          ...period,
          subject_id: subject,
          ...(action === "reject"
            ? { reason: reason[subject].trim() }
            : {}),
        }
      );

      await load();
    },
    action === "approve"
      ? "Subject batch approved successfully."
      : "Subject batch rejected successfully."
    );
  }

  async function publishResults() {
    await run(async () => {
      await resultRequest(
        "admin/result-publications",
        "POST",
        period
      );

      await load();
    }, "Entire class-term published successfully.");
  }

  /* =========================================
     ADMIN SUMMARY STATISTICS
  ========================================= */

  const allBatches = review?.batches ?? [];

  const totalBatches = allBatches.length;

  const submittedCount = allBatches.filter(
    (batch) => batch.status === "submitted"
  ).length;

  const approvedCount = allBatches.filter(
    (batch) => batch.status === "approved"
  ).length;

  const rejectedCount = allBatches.filter(
    (batch) => batch.status === "rejected"
  ).length;

  const canPublish = !!review && !review.publication;

  /* =========================================
     ADMIN SEARCH AND FILTERS
  ========================================= */

  const filteredBatches = useMemo(() => {
    const searchValue = search.trim().toLowerCase();

    return (review?.batches ?? []).filter((batch) => {
      const matchesSearch =
        batch.subject_name
          .toLowerCase()
          .includes(searchValue);

      const matchesStatus =
        statusFilter === "all" ||
        batch.status === statusFilter;

      const matchesSubject =
        subjectFilter === "all" ||
        batch.subject_id === subjectFilter;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesSubject
      );
    });
  }, [
    review,
    search,
    statusFilter,
    subjectFilter,
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredBatches.length / PAGE_SIZE)
  );

  const safePage = Math.min(currentPage, totalPages);

  const visibleBatches = filteredBatches.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  const selectedBatch = allBatches.find(
    (batch) =>
      batch.subject_id === selectedBatchSubjectID
  );

  const selectedBatchScores = review?.results.filter(
    (score) =>
      score.subject.id === selectedBatchSubjectID
  ) ?? [];

  const selectedBatchHistory = review?.events.filter(
    (event) =>
      event.subject_id === selectedBatchSubjectID
  ) ?? [];

  const historyPages = Math.max(
    1,
    Math.ceil(selectedBatchHistory.length / HISTORY_PAGE_SIZE),
  );
  const safeHistoryPage = Math.min(historyPage, historyPages);
  const visibleHistory = selectedBatchHistory.slice(
    (safeHistoryPage - 1) * HISTORY_PAGE_SIZE,
    safeHistoryPage * HISTORY_PAGE_SIZE,
  );

  const studentsWithScores = selectedBatch
    ? review?.students.filter((student) =>
        selectedBatchScores.some(
          (score) => score.student.id === student.id
        )
      ).length ?? 0
    : 0;

  const totalStudents = review?.students.length ?? 0;

  /* =========================================
     TEACHER WORKFLOW
     KEEP EXISTING FUNCTIONALITY
  ========================================= */

  if (teacher) {
    const currentBatch = review?.batches.find((batch) => batch.subject_id === subjectID);
    const batchStatus = currentBatch?.status ?? "missing";
    const canEdit = !!review && !review.publication && ["missing", "draft", "rejected"].includes(batchStatus);
    const pageCount = Math.max(1, Math.ceil((review?.students.length ?? 0) / TEACHER_PAGE_SIZE));
    const page = Math.min(teacherPage, pageCount);
    const pageStudents = review?.students.slice((page - 1) * TEACHER_PAGE_SIZE, page * TEACHER_PAGE_SIZE) ?? [];
    return (
      <main className="teacher-results">
        <header className="teacher-results__header"><div className="teacher-results__heading"><span className="teacher-results__icon"><BookOpen size={21} /></span><div><h1>Subject Results</h1><p>Enter and manage students' scores for your assigned subject. Save as draft and submit when complete.</p></div></div></header>
        <section className="teacher-results__period" aria-label="Active academic period"><div><CalendarDays size={20} /><span>Academic Session<strong>{activePeriod?.academic_session_name ?? "—"}</strong></span></div><div><Layers size={20} /><span>Term<strong>{activePeriod?.term_name?.replaceAll("_", " ") ?? "—"}</strong></span></div></section>
        {periodError && <p className="teacher-results__error" role="alert">{periodError}</p>}{error && <p className="teacher-results__error" role="alert">{error}</p>}{message && <p className="teacher-results__message" role="status">{message}</p>}
        <fieldset disabled={busy || loadingOptions || !activePeriod} className="teacher-results__filters">
          <label>Assigned Class<select value={classID} onChange={(event) => { setClassID(event.target.value); setSubjectID(""); reset(); }}><option value="">Select class</option>{teacherClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Subject<select value={subjectID} disabled={!classID} onChange={(event) => { setSubjectID(event.target.value); reset(); }}><option value="">Select subject</option>{teacherSubjects.map((item) => <option key={item.subject_id} value={item.subject_id}>{item.subject_name}</option>)}</select></label>
          <button type="button" disabled={!classID || !subjectID || !activePeriod} onClick={() => void run(load)}><Search size={16} /> Load Results</button>
        </fieldset>
        {loadingOptions && <p role="status">Loading assigned classes and active term...</p>}{!loadingOptions && activePeriod && !teacherClasses.length && <p role="status">No class and subject assignments are available for the active term.</p>}
        {review && currentBatch && <section className="teacher-results__scores">
          {review.publication && <p role="status">Published {formatDateTime(review.publication.published_at)}. This class-term is locked.</p>}
          <div className="teacher-results__section-heading"><h2>Students' Results</h2><span className={`teacher-results__status teacher-results__status--${batchStatus}`}>{formatTeacherBatchStatus(batchStatus)}</span></div>
          {currentBatch.rejection_reason && <p role="alert">Correction requested: {currentBatch.rejection_reason}</p>}
          {review.students.length ? <div className="teacher-results__table-wrap"><table className="teacher-results__table"><thead><tr><th>S/N</th><th>Admission No.</th><th>Student Name</th><th>CA (40)</th><th>Exam (60)</th><th>Total (100)</th><th>Grade</th></tr></thead><tbody>
            {pageStudents.map((student,index)=>{const score=review.results.find((item)=>item.student.id===student.id&&item.subject.id===subjectID);return <ScoreRow key={student.id} student={student} score={score} number={(page-1)*TEACHER_PAGE_SIZE+index+1} admissionNumber={student.admission_number} values={scoreInputs[student.id]??{ca:"",exam:""}} disabled={busy||!canEdit} onChange={setTeacherScore}/>;})}
          </tbody></table></div> : <p>No enrolled students.</p>}
          {review.students.length>0&&<div className="teacher-results__pagination"><span>Showing {(page-1)*TEACHER_PAGE_SIZE+1}-{Math.min(page*TEACHER_PAGE_SIZE,review.students.length)} of {review.students.length} students</span><div><button aria-label="Previous page" disabled={page===1} onClick={()=>setTeacherPage(page-1)}><ChevronLeft size={16}/></button>{Array.from({length:pageCount},(_,i)=>i+1).map((n)=><button key={n} aria-current={n===page?"page":undefined} className={n===page?"is-active":""} onClick={()=>setTeacherPage(n)}>{n}</button>)}<button aria-label="Next page" disabled={page===pageCount} onClick={()=>setTeacherPage(page+1)}><ChevronRight size={16}/></button></div></div>}
          <div className="teacher-results__actions"><button disabled={busy||!canEdit||!review.students.length} onClick={()=>void saveDraft()}><FileCheck2 size={16}/> Save Draft</button><button disabled={busy||!canEdit||!review.students.length} onClick={()=>void submitTeacherResults()}><Send size={16}/> {batchStatus==="rejected"?"Resubmit Results":"Submit Results"}</button></div>
        </section>}
        {review&&!currentBatch&&<p role="alert">No subject offering is configured for the selected class and subject.</p>}
      </main>
    );
  }

  /* =========================================
     ADMIN RESULTS MANAGEMENT
  ========================================= */

  return (
    <main className="result-workspace result-admin-page">
      {/* PAGE BANNER */}

      <section className="result-admin-banner">
        <div>
          <h1>Results Management</h1>
          <p>
            Review teacher-submitted results, track
            approvals, and publish completed term results.
          </p>
        </div>

        <GraduationCap
          size={94}
          className="result-admin-banner-icon"
          aria-hidden="true"
        />
      </section>

      {/* SUMMARY CARDS */}

      <section className="result-admin-stats">
        <div className="result-admin-stat-card">
          <div className="result-admin-stat-icon blue">
            <Layers size={27} />
          </div>

          <div>
            <span>Total Subject Batches</span>
            <strong>
              {review ? totalBatches : "—"}
            </strong>
            <small>Selected class-term</small>
          </div>
        </div>

        <div className="result-admin-stat-card">
          <div className="result-admin-stat-icon orange">
            <Clock3 size={27} />
          </div>

          <div>
            <span>Submitted</span>
            <strong>
              {review ? submittedCount : "—"}
            </strong>
            <small>Awaiting review</small>
          </div>
        </div>

        <div className="result-admin-stat-card">
          <div className="result-admin-stat-icon green">
            <CheckCircle2 size={27} />
          </div>

          <div>
            <span>Approved</span>
            <strong>
              {review ? approvedCount : "—"}
            </strong>
            <small>Reviewed and accepted</small>
          </div>
        </div>

        <div className="result-admin-stat-card">
          <div className="result-admin-stat-icon red">
            <XCircle size={27} />
          </div>

          <div>
            <span>Rejected</span>
            <strong>
              {review ? rejectedCount : "—"}
            </strong>
            <small>Awaiting corrections</small>
          </div>
        </div>
      </section>

      {/* ACADEMIC PERIOD FILTERS */}

      <section className="result-admin-panel">
        <div className="result-admin-panel-heading">
          <div>
            <h2>Academic Period</h2>
            <p>
              Select a session, class, and term to load
              subject results.
            </p>
          </div>

          <Link
            className="result-admin-subject-link"
            to="/admin/subjects"
          >
            <BookOpen size={17} />
            Manage Class Subjects
          </Link>
        </div>

        <fieldset
          disabled={busy || loadingOptions}
          className="result-admin-period-filters"
        >
          <label>
            Academic Session
            <select
              value={sessionID}
              onChange={(event) => {
                setSessionID(event.target.value);
                setClassID("");
                setTermID("");
                reset();
              }}
            >
              <option value="">Select session</option>

              {options.sessions.map((session) => (
                <option
                  key={session.id}
                  value={session.id}
                >
                  {session.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Class
            <select
              value={classID}
              onChange={(event) => {
                setClassID(event.target.value);
                reset();
              }}
            >
              <option value="">Select class</option>

              {classes.map((schoolClass) => (
                <option
                  key={schoolClass.id}
                  value={schoolClass.id}
                >
                  {schoolClass.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Term
            <select
              value={termID}
              onChange={(event) => {
                setTermID(event.target.value);
                reset();
              }}
            >
              <option value="">Select term</option>

              {availableTerms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="result-admin-primary-button"
            disabled={
              !sessionID ||
              !classID ||
              !termID ||
              busy ||
              loadingOptions
            }
            onClick={() => void run(load)}
          >
            <Search size={17} />
            Load Results
          </button>
        </fieldset>
      </section>

      {/* GENERAL FEEDBACK */}

      {error && (
        <p className="result-admin-error" role="alert">
          {error}
        </p>
      )}

      {message && (
        <p className="result-admin-success" role="status">
          {message}
        </p>
      )}

      {/* RESULTS CONTENT */}

      {!review ? (
        <section className="result-admin-panel result-admin-placeholder">
          <ClipboardList size={42} />

          <h2>No Results Loaded</h2>

          <p>
            Select an academic session, class, and term,
            then click Load Results to review teacher
            submissions.
          </p>
        </section>
      ) : (
        <>
          {/* PUBLICATION STATUS */}

          <section className="result-admin-publication">
            <div>
              <span
                className={`result-admin-publication-badge ${
                  review.publication
                    ? "published"
                    : "unpublished"
                }`}
              >
                {review.publication
                  ? "Published"
                  : "Not Published"}
              </span>

              <h3>
                {selectedClass?.name ?? "Selected Class"}
                {" · "}
                {selectedSession?.name ?? "Academic Session"}
                {" · "}
                {selectedTerm?.name.replaceAll("_", " ") ??
                  "Term"}
              </h3>

              <p>
                {review.publication
                  ? `Published on ${formatDateTime(
                      review.publication.published_at
                    )}. This class-term is locked.`
                  : `${approvedCount} of ${totalBatches} subject batches approved.`}
              </p>
            </div>

            <button
              type="button"
              className="result-admin-publish-button"
              disabled={busy || !canPublish}
              onClick={() => void publishResults()}
              title={
                canPublish
                  ? "Publish the latest administrator-approved class result"
                  : "This class-term has already been published"
              }
            >
              <Send size={17} />
              {review.publication
                ? "Already Published"
                : "Publish Complete Class-Term"}
            </button>
          </section>

          {review.batches.length === 0 && (
            <p className="result-admin-error" role="alert">
              No subject offering configuration is
              available for this class-term. Configure
              the class subjects before continuing.
            </p>
          )}

          {/* OVERSIGHT AND PREVIEW */}

          <div className="result-admin-content-grid">
            {/* LEFT: OVERSIGHT TABLE */}

            <div>
            <section className="result-admin-panel result-admin-oversight">
              <div className="result-admin-panel-heading">
                <div>
                  <h2>Result Oversight</h2>
                  <p>
                    Review subject batch submissions
                    and approval status.
                  </p>
                </div>
              </div>

              <div className="result-admin-toolbar">
                <div className="result-admin-search">
                  <Search size={17} />

                  <input
                    type="search"
                    placeholder="Search subjects..."
                    aria-label="Search subjects"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setCurrentPage(1);
                    }}
                  />
                </div>

                <select
                  aria-label="Filter by subject"
                  value={subjectFilter}
                  onChange={(event) => {
                    setSubjectFilter(event.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="all">All Subjects</option>

                  {allBatches.map((batch) => (
                    <option
                      key={batch.subject_id}
                      value={batch.subject_id}
                    >
                      {batch.subject_name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(event) => {
                    setStatusFilter(event.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="missing">Missing</option>
                  <option value="draft">Draft</option>
                  <option value="submitted">
                    Submitted
                  </option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              <div className="result-table-scroll">
                <table className="result-admin-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Subject</th>
                      <th>Coverage</th>
                      <th>Status</th>
                      <th>Submitted</th>
                      <th>Action</th>
                    </tr>
                  </thead>

                  <tbody>
                    {visibleBatches.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="result-admin-empty"
                        >
                          No matching subject batches.
                        </td>
                      </tr>
                    ) : (
                      visibleBatches.map((batch, index) => {
                        const recordedScores =
                          review.results.filter(
                            (score) =>
                              score.subject.id ===
                              batch.subject_id
                          ).length;

                        return (
                          <tr
                            key={batch.subject_id}
                            className={
                              selectedBatchSubjectID ===
                              batch.subject_id
                                ? "result-admin-selected-row"
                                : ""
                            }
                          >
                            <td>
                              {(safePage - 1) *
                                PAGE_SIZE +
                                index +
                                1}
                            </td>

                            <td>
                              <strong>
                                {batch.subject_name}
                              </strong>
                            </td>

                            <td>
                              {recordedScores}/
                              {totalStudents}
                            </td>

                            <td>
                              <span
                                className={`result-admin-status ${batch.status}`}
                              >
                                {formatStatus(
                                  batch.status
                                )}
                              </span>
                            </td>

                            <td>
                              {formatDate(
                                batch.submitted_at
                              )}
                            </td>

                            <td>
                              <button
                                type="button"
                                className="result-admin-review-button"
                                onClick={() => {
                                  setSelectedBatchSubjectID(
                                    batch.subject_id
                                  );
                                  setHistoryPage(1);
                                  setError("");
                                }}
                              >
                                <Eye size={15} />
                                Review
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="result-admin-pagination">
                <span>
                  Showing{" "}
                  {filteredBatches.length === 0
                    ? 0
                    : (safePage - 1) *
                        PAGE_SIZE +
                      1}
                  {" – "}
                  {Math.min(
                    safePage * PAGE_SIZE,
                    filteredBatches.length
                  )}
                  {" of "}
                  {filteredBatches.length}
                </span>

                <div>
                  <button
                    type="button"
                    disabled={safePage === 1}
                    onClick={() =>
                      setCurrentPage(safePage - 1)
                    }
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={16} />
                  </button>

                  <span>
                    Page {safePage} of {totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={
                      safePage === totalPages
                    }
                    onClick={() =>
                      setCurrentPage(safePage + 1)
                    }
                    aria-label="Next page"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </section>

            {selectedBatch && (
              <section className="result-admin-panel result-admin-history">
                <h3>Batch History — {selectedBatch.subject_name}</h3>
                {selectedBatchHistory.length === 0 ? (
                  <p>No submission or review events yet.</p>
                ) : (
                  <>
                    <ul>
                      {visibleHistory.map((event, index) => (
                        <li key={(safeHistoryPage - 1) * HISTORY_PAGE_SIZE + index}>
                          <strong>{event.action}</strong>
                          <span>{formatDateTime(event.occurred_at)}</span>
                          <small>Actor: {event.actor_id}</small>
                          {event.reason && <p>{event.reason}</p>}
                        </li>
                      ))}
                    </ul>
                    <div className="result-admin-pagination">
                      <span>
                        Showing {(safeHistoryPage - 1) * HISTORY_PAGE_SIZE + 1}
                        {" – "}
                        {Math.min(safeHistoryPage * HISTORY_PAGE_SIZE, selectedBatchHistory.length)}
                        {" of "}{selectedBatchHistory.length}
                      </span>
                      {historyPages > 1 && (
                        <div>
                          <button type="button" disabled={safeHistoryPage === 1}
                            onClick={() => setHistoryPage(safeHistoryPage - 1)}
                            aria-label="Previous history page">
                            <ChevronLeft size={16} />
                          </button>
                          <span>Page {safeHistoryPage} of {historyPages}</span>
                          <button type="button" disabled={safeHistoryPage === historyPages}
                            onClick={() => setHistoryPage(safeHistoryPage + 1)}
                            aria-label="Next history page">
                            <ChevronRight size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </section>
            )}
            </div>

            {/* RIGHT: SUBMISSION PREVIEW */}

            <section className="result-admin-panel result-admin-preview">
              <div className="result-admin-panel-heading">
                <div>
                  <h2>Submission Preview</h2>
                  <p>
                    View student scores and review
                    the selected subject batch.
                  </p>
                </div>

                <Eye size={20} />
              </div>

              {!selectedBatch ? (
                <div className="result-admin-preview-empty">
                  <FileCheck2 size={40} />

                  <p>
                    Select a subject batch to view
                    its results.
                  </p>
                </div>
              ) : (
                <>
                  <div className="result-admin-preview-header">
                    <div>
                      <span>Selected Subject</span>
                      <h3>
                        {selectedBatch.subject_name}
                      </h3>
                    </div>

                    <span
                      className={`result-admin-status ${selectedBatch.status}`}
                    >
                      {formatStatus(
                        selectedBatch.status
                      )}
                    </span>
                  </div>

                  <div className="result-admin-detail-grid">
                    <div>
                      <span>Student Scores</span>
                      <strong>
                        {studentsWithScores}/
                        {totalStudents}
                      </strong>
                    </div>

                    <div>
                      <span>Submitted At</span>
                      <strong>
                        {formatDateTime(
                          selectedBatch.submitted_at
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>Reviewed At</span>
                      <strong>
                        {formatDateTime(
                          selectedBatch.reviewed_at
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>Batch Status</span>
                      <strong>
                        {formatStatus(
                          selectedBatch.status
                        )}
                      </strong>
                    </div>
                  </div>

                  {selectedBatch.rejection_reason && (
                    <div className="result-admin-rejection-note">
                      <strong>
                        Previous Rejection Reason
                      </strong>

                      <p>
                        {selectedBatch.rejection_reason}
                      </p>
                    </div>
                  )}

                  {/* READ-ONLY SCORES */}

                  <div className="result-admin-scores-heading">
                    <h3>Student Scores</h3>
                    <span>Read-only</span>
                  </div>

                  <div className="result-table-scroll">
                    <table className="result-admin-score-table">
                      <thead>
                        <tr>
                          <th>Student</th>
                          <th>CA</th>
                          <th>Exam</th>
                          <th>Total</th>
                          <th>Grade</th>
                        </tr>
                      </thead>

                      <tbody>
                        {review.students.length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              className="result-admin-empty"
                            >
                              No enrolled students.
                            </td>
                          </tr>
                        ) : (
                          review.students.map(
                            (student) => {
                              const score =
                                selectedBatchScores.find(
                                  (result) =>
                                    result.student.id ===
                                    student.id
                                );

                              return (
                                <tr key={student.id}>
                                  <td>
                                    {student.name}
                                  </td>

                                  <td>
                                    {score?.ca_score ??
                                      "Missing"}
                                  </td>

                                  <td>
                                    {score?.exam_score ??
                                      "—"}
                                  </td>

                                  <td>
                                    {score?.total_score ??
                                      "—"}
                                  </td>

                                  <td>
                                    {score?.grade ?? "—"}
                                  </td>
                                </tr>
                              );
                            }
                          )
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* REVIEW ACTIONS */}

                  {selectedBatch.status === "submitted" &&
                    !review.publication && (
                      <fieldset
                        disabled={busy}
                        className="result-admin-review-actions"
                      >
                        <button
                          type="button"
                          className="result-admin-approve-button"
                          onClick={() =>
                            void transition(
                              "approve",
                              selectedBatch.subject_id
                            )
                          }
                        >
                          <CheckCircle2 size={17} />
                          Approve Batch
                        </button>

                        <form
                          onSubmit={(event) => {
                            event.preventDefault();

                            void transition(
                              "reject",
                              selectedBatch.subject_id
                            );
                          }}
                        >
                          <label>
                            Rejection Reason
                            <textarea
                              required
                              maxLength={2000}
                              placeholder="Explain why the batch is being rejected..."
                              value={
                                reason[
                                  selectedBatch.subject_id
                                ] ?? ""
                              }
                              onChange={(event) =>
                                setReason({
                                  ...reason,
                                  [selectedBatch.subject_id]:
                                    event.target.value,
                                })
                              }
                            />
                          </label>

                          <button
                            type="submit"
                            className="result-admin-reject-button"
                          >
                            <XCircle size={17} />
                            Reject Batch
                          </button>
                        </form>
                      </fieldset>
                    )}

                  {review.publication && (
                    <p className="result-admin-info">
                      This class-term has been published
                      and is locked.
                    </p>
                  )}

                </>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}

export default ResultWorkflow;
