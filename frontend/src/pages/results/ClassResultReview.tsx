import { PDFViewer } from "@react-pdf/renderer";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReportCardPdf, {
  type ClassResultReviewData,
  type SchoolBranding,
  type ResultSignatureImages,
} from "../../components/results/ReportCardPdf";
import { getClassResultSignatureDataUrl } from "../../services/resultSignatureService.ts";
import {
  approveClassResult,
  getClassSubmissionProgress,
  getLatestClassResultReview,
  getSchoolBranding,
  getSchoolLogoObjectUrl,
  returnClassResult,
  saveClassResultRemarks,
  signClassResult,
  type ClassResultPeriod,
  type ClassResultReviewRole,
  type ClassSubmissionProgress,
} from "../../services/classResultReviewService";
import { getClasses } from "../../services/adminService";
import { resultRequest, type Reference } from "../../services/resultService";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import "./ClassResultReview.css";
import "./Results.css";

export type ClassResultReviewChoice = ClassResultPeriod & {
  className: string;
  sessionName: string;
  termName: string;
};

export type ClassResultReviewProps = {
  role: ClassResultReviewRole;
};

type ReviewWorkflowOptions = {
  sessions: Reference[];
  terms: (Reference & { academic_session_id: string })[];
  class_assignments: (ClassResultPeriod & {
    class_name: string;
  })[];
};

const PAGE_SIZE = 10;

function friendlyVersionStatus(status: string): string {
  switch (status) {
    case "compiled":
      return "Ready for Class Teacher review";
    case "class_teacher_signed":
      return "Awaiting Administrator Approval";
    case "returned":
      return "Returned for Correction";
    case "admin_approved":
      return "Administrator Approved";
    case "superseded":
      return "Superseded";
    default:
      return status.replaceAll("_", " ");
  }
}

export default function ClassResultReview({
  role,
}: ClassResultReviewProps) {
  const [activePeriod, setActivePeriod] =
    useState<TeacherAcademicPeriod | null>(null);
  const [choices, setChoices] = useState<ClassResultReviewChoice[]>([]);
  const [choicesLoading, setChoicesLoading] = useState(true);
  const [choiceIndex, setChoiceIndex] = useState("");
  const [review, setReview] = useState<ClassResultReviewData | null>(null);
  const [progress, setProgress] = useState<ClassSubmissionProgress | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState("");
  const [school, setSchool] = useState<SchoolBranding | null>(null);
  const [logoSrc, setLogoSrc] = useState<string | null>(null);
  const [studentId, setStudentId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState("");
  const [returnConfirmationOpen, setReturnConfirmationOpen] = useState(false);
  const [returnSubjectIds, setReturnSubjectIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [signatureImages, setSignatureImages] =
    useState<ResultSignatureImages | null>(null);
  const [signatureError, setSignatureError] = useState("");
  const [signConfirmationOpen, setSignConfirmationOpen] = useState(false);
  const [latestChecked, setLatestChecked] = useState(false);
  const [noCompiledVersion, setNoCompiledVersion] = useState(false);
  const [subjectScroll, setSubjectScroll] = useState({ left: false, right: false });
  const subjectTrackRef = useRef<HTMLDivElement>(null);
  const automaticReviewAttempt = useRef<string | null>(null);

  const selectedChoice = choiceIndex === "" ? null : choices[Number(choiceIndex)] ?? null;
  const selectedPeriodKey = selectedChoice
    ? `${selectedChoice.class_id}:${selectedChoice.academic_session_id}:${selectedChoice.term_id}`
    : "";
  const students = useMemo(
    () => review?.students ?? [],
    [review],
  );
  const submittedSubjectCount =
    progress?.batches.filter(
      (batch) => batch.status === "submitted" || batch.status === "approved",
    ).length ?? 0;
  const allSubjectsSubmitted =
    !!progress &&
    progress.batches.length > 0 &&
    progress.batches.every(
      (batch) => batch.status === "submitted" || batch.status === "approved",
    );
  const totalPages = Math.max(1, Math.ceil(students.length / PAGE_SIZE));
  const pageStudents = students.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const remarksComplete =
    students.length > 0 &&
    students.every((item) => (remarks[item.student.id] ?? "").trim().length > 0);
  const remarksDirty =
    !!review &&
    students.some((item) => {
      const saved = role === "teacher"
        ? item.class_teacher_remark
        : item.administrator_remark;
      return (remarks[item.student.id] ?? "") !== saved;
    });
  const remarksSaved = remarksComplete && !remarksDirty;
  const versionStatus = review?.version.status;
  const returnableSubjects = progress?.batches.filter(
    (batch) => batch.status === "submitted" || batch.status === "approved",
  ) ?? [];
  const adminCanReturn =
    role === "admin" &&
    (versionStatus === "compiled" || versionStatus === "class_teacher_signed") &&
    !!progress &&
    !progress.publication &&
    !progressLoading &&
    !progressError;
  const canConfirmReturn =
    adminCanReturn &&
    !saving &&
    returnReason.trim().length > 0 &&
    returnSubjectIds.length > 0 &&
    returnSubjectIds.every((id) =>
      returnableSubjects.some((batch) => batch.subject_id === id),
    );

  useEffect(() => {
    setReturnConfirmationOpen(false);
    setReturnSubjectIds([]);
    setReturnReason("");
  }, [selectedPeriodKey, review?.version.id, versionStatus]);
  const canSign =
    role === "teacher" &&
    versionStatus === "compiled" &&
    allSubjectsSubmitted &&
    remarksSaved &&
    !saving;

  useEffect(() => {
    let cancelled = false;

    async function loadChoices() {
      setChoicesLoading(true);
      setChoices([]);
      setChoiceIndex("");
      setReview(null);
      setStudentId("");
      setActivePeriod(null);
      try {
        const [options, teacherPeriod] = await Promise.all([
          resultRequest<ReviewWorkflowOptions>(`${role}/result-options`),
          role === "teacher"
            ? getTeacherActivePeriod()
            : Promise.resolve(null),
        ]);

        if (role === "teacher") {
          if (!teacherPeriod) {
            throw new Error("No active academic period is available.");
          }
          const nextChoices = options.class_assignments
            .filter(
              (assignment) =>
                assignment.academic_session_id ===
                  teacherPeriod.academic_session_id &&
                assignment.term_id === teacherPeriod.term_id,
            )
            .map((assignment) => ({
              class_id: assignment.class_id,
              academic_session_id: assignment.academic_session_id,
              term_id: assignment.term_id,
              className: assignment.class_name,
              sessionName: teacherPeriod.academic_session_name,
              termName: teacherPeriod.term_name,
            }));

          if (!cancelled) {
            setActivePeriod(teacherPeriod);
            setChoices(nextChoices);
            setChoiceIndex(nextChoices.length === 1 ? "0" : "");
          }
          return;
        }

        const sessionNames = new Map(options.sessions.map((session) => [session.id, session.name]));
        const classes = await getClasses();
        const classNames = new Map(classes.map((item) => [item.id, item.name]));
        const nextChoices = options.terms.flatMap((term) =>
          classes.map((item) => ({
            class_id: item.id,
            academic_session_id: term.academic_session_id,
            term_id: term.id,
            className: classNames.get(item.id) ?? item.name,
            sessionName: sessionNames.get(term.academic_session_id) ?? "Academic session",
            termName: term.name,
          })),
        );

        if (!cancelled) setChoices(nextChoices);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Unable to load authorized class periods.");
        }
      } finally {
        if (!cancelled) setChoicesLoading(false);
      }
    }

    void loadChoices();
    return () => {
      cancelled = true;
    };
  }, [role]);

  useEffect(() => {
    if (!selectedChoice) {
      setProgress(null);
      setProgressError("");
      return;
    }

    let cancelled = false;
    let requestInFlight = false;
    let firstLoad = true;
    setProgress(null);
    setProgressLoading(true);
    setProgressError("");

    const refreshProgress = async () => {
      if (cancelled || requestInFlight) return;
      requestInFlight = true;
      try {
        const result = await getClassSubmissionProgress(selectedChoice, role);
        if (!cancelled) {
          setProgress(result);
          setProgressError("");
        }
      } catch (cause) {
        if (!cancelled) {
          setProgressError(
            cause instanceof Error
              ? cause.message
              : "Unable to load subject submission progress.",
          );
        }
      } finally {
        requestInFlight = false;
        if (!cancelled && firstLoad) {
          firstLoad = false;
          setProgressLoading(false);
        }
      }
    };

    void refreshProgress();
    const intervalID = window.setInterval(() => void refreshProgress(), 15000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalID);
    };
  }, [
    role,
    selectedChoice?.class_id,
    selectedChoice?.academic_session_id,
    selectedChoice?.term_id,
  ]);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function loadBranding() {
      try {
        const [profile, logo] = await Promise.all([
          getSchoolBranding(),
          getSchoolLogoObjectUrl(),
        ]);
        objectUrl = logo;
        if (cancelled) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        setSchool(profile);
        setLogoSrc(logo);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Unable to load school branding.");
        }
      }
    }

    void loadBranding();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  const signatureVersionId = review?.version.id;
  const teacherSigned = Boolean(
    review?.version.class_teacher_signed_by &&
    review?.version.class_teacher_signed_at,
  );
  const administratorSigned = Boolean(
    review?.version.admin_approved_by &&
    review?.version.admin_approved_at,
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setSignatureImages(null);
    setSignatureError("");

    if (signatureVersionId) {
      Promise.all([
        teacherSigned
          ? getClassResultSignatureDataUrl(
              role, signatureVersionId, "class-teacher", controller.signal,
            )
          : Promise.resolve(null),
        administratorSigned
          ? getClassResultSignatureDataUrl(
              role, signatureVersionId, "administrator", controller.signal,
            )
          : Promise.resolve(null),
      ]).then(([classTeacher, administrator]) => {
        if (active) {
          setSignatureImages({
            versionId: signatureVersionId,
            classTeacher,
            administrator,
          });
        }
      }).catch(() => {
        if (active) {
          setSignatureError(
            "Report signature images could not be loaded. Retry loading the result.",
          );
        }
      });
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [role, signatureVersionId, teacherSigned, administratorSigned]);

  const loadReview = useCallback(async () => {
    if (!selectedChoice) return;
    setLoading(true);
    setError("");
    setSuccess("");
    setReview(null);
    setStudentId("");
    setLatestChecked(false);
    setNoCompiledVersion(false);
    try {
      const result = await getLatestClassResultReview(role, selectedChoice);
      setReview(result);
      setStudentId(result.students[0]?.student.id ?? "");
      setCurrentPage(1);
      setRemarks(Object.fromEntries(result.students.map((item) => [
        item.student.id,
        role === "teacher" ? item.class_teacher_remark : item.administrator_remark,
      ])));
    } catch (cause) {
      if (role === "teacher" && cause instanceof Error && cause.message === "Resource not found") {
        setNoCompiledVersion(true);
        setError("");
      } else {
        setError(cause instanceof Error ? cause.message : "Unable to load the class result.");
      }
    } finally {
      setLoading(false);
      setLatestChecked(true);
    }
  }, [role, selectedChoice]);

  async function refreshCurrentVersion() {
    if (!review || !selectedChoice) return;
    const latestData = await getLatestClassResultReview(role, selectedChoice);
    if (latestData.version.id !== review.version.id) {
      setPreviewOpen(false);
      setSignConfirmationOpen(false);
      setCurrentPage(1);
    }
    setReview(latestData);
    setStudentId((current) =>
      latestData.students.some((item) => item.student.id === current)
        ? current
        : latestData.students[0]?.student.id ?? "",
    );
    setRemarks(Object.fromEntries(latestData.students.map((item) => [
      item.student.id,
      role === "teacher" ? item.class_teacher_remark : item.administrator_remark,
    ])));
  }

  async function saveRemarks() {
    if (!review) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await saveClassResultRemarks(role, review.version.id, review.students.map((item) => ({
        student_id: item.student.id,
        remark: remarks[item.student.id] ?? "",
      })));
      await refreshCurrentVersion();
      setSuccess("Individual student remarks saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save student remarks.");
    } finally {
      setSaving(false);
    }
  }

  async function runVersionAction(action: () => Promise<unknown>): Promise<boolean> {
    if (!review) return false;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await action();
      await refreshCurrentVersion();
      setReturnReason("");
      setSuccess("Class-result workflow updated successfully.");
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the class-result version.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function confirmClassTeacherSign() {
    if (!review || !canSign) return;
    const signed = await runVersionAction(() => signClassResult(review.version.id));
    if (signed) setSignConfirmationOpen(false);
  }

  const updateSubjectScroll = useCallback(() => {
    const track = subjectTrackRef.current;
    if (!track) return;
    setSubjectScroll({
      left: track.scrollLeft > 4,
      right: track.scrollLeft + track.clientWidth < track.scrollWidth - 4,
    });
  }, []);

  function scrollSubjects(direction: -1 | 1) {
    subjectTrackRef.current?.scrollBy({
      left: direction * 240,
      behavior: "smooth",
    });
  }

  useEffect(() => {
    if (role !== "teacher" || !selectedChoice) return;
    void loadReview();
  }, [
    role,
    selectedChoice,
    loadReview,
  ]);

  useEffect(() => {
    if (
      role !== "teacher" ||
      !selectedChoice ||
      !allSubjectsSubmitted ||
      !latestChecked ||
      (!noCompiledVersion &&
        versionStatus !== "returned" &&
        versionStatus !== "superseded")
    ) {
      return;
    }

    if (automaticReviewAttempt.current === selectedPeriodKey) return;
    automaticReviewAttempt.current = selectedPeriodKey;
    void loadReview();
  }, [
    role,
    selectedChoice,
    selectedPeriodKey,
    allSubjectsSubmitted,
    latestChecked,
    noCompiledVersion,
    versionStatus,
    loadReview,
  ]);

  useEffect(() => {
    updateSubjectScroll();
    window.addEventListener("resize", updateSubjectScroll);
    return () => window.removeEventListener("resize", updateSubjectScroll);
  }, [progress?.batches.length]);

  useEffect(() => {
    if (!previewOpen && !signConfirmationOpen && !returnConfirmationOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        setPreviewOpen(false);
        setSignConfirmationOpen(false);
        setReturnConfirmationOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewOpen, signConfirmationOpen, returnConfirmationOpen, saving]);

  const teacherCanEdit = role === "teacher" && versionStatus === "compiled";
  const adminCanEdit = role === "admin" && versionStatus === "class_teacher_signed";
  const canEditRemarks = teacherCanEdit || adminCanEdit;
  const adminCanDecide = role === "admin" && versionStatus === "class_teacher_signed";
  const canApprove =
    adminCanDecide &&
    remarksSaved &&
    students.every((item) => item.class_teacher_remark.trim().length > 0) &&
    !saving;

  return (
    <main className="result-workspace class-result-review-page">
      <header className="class-result-review-header">
        <div>
          <p className="class-result-review-eyebrow">RESULTS MANAGEMENT</p>
          <h1>Class Result Review</h1>
          <p>Review the compiled result and preview an individual report card.</p>
        </div>
        <span className="class-result-review-role">{role === "teacher" ? "Class Teacher" : "Administrator"}</span>
      </header>

      {role === "teacher" && activePeriod && (
        <section
          className="result-card class-result-review-period"
          aria-label="Active academic period"
        >
          <div>
            <span>Academic Session</span>
            <strong>{activePeriod.academic_session_name}</strong>
          </div>
          <div>
            <span>Term</span>
            <strong>{activePeriod.term_name}</strong>
          </div>
          <div>
            <span>Class</span>
            <strong>{selectedChoice?.className ?? "Select assigned class"}</strong>
          </div>
        </section>
      )}

      <section className="result-card class-result-review-controls" aria-label="Choose class result">
        <label htmlFor="class-result-period">
          {role === "teacher" ? "Assigned class" : "Class and academic period"}
        </label>
        <div>
          <select
            id="class-result-period"
            value={choiceIndex}
            onChange={(event) => {
              setChoiceIndex(event.target.value);
              setReview(null);
              setStudentId("");
              setError("");
            }}
          >
            <option value="">{choicesLoading ? "Loading authorized periods…" : "Select a class and period"}</option>
            {choices.map((choice, index) => (
              <option key={`${choice.class_id}-${choice.term_id}`} value={index}>
                {role === "teacher"
                  ? choice.className
                  : `${choice.className} / ${choice.sessionName} / ${choice.termName}`}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void loadReview()} disabled={!selectedChoice || loading || choicesLoading}>
            {loading ? "Loading…" : "Load compiled result"}
          </button>
        </div>
        {!choicesLoading && choices.length === 0 && (
          <p>No authorized class and period choices are available.</p>
        )}
      </section>

      {role === "teacher" && selectedChoice && (
        <section
          className="result-card class-result-review-progress"
          aria-label="Subject submission status"
        >
          <h2>Subject Submission Status</h2>
          {progressLoading ? (
            <p role="status">Loading subject submissions…</p>
          ) : progressError ? (
            <p role="alert">{progressError}</p>
          ) : progress ? (
            <>
              <p>
                {submittedSubjectCount} of {progress.batches.length} subjects
                submitted
              </p>
              <div className="class-result-review-subject-carousel">
                {subjectScroll.left && <button type="button" aria-label="Scroll subjects left" onClick={() => scrollSubjects(-1)}><ChevronLeft size={18} /></button>}
                <div ref={subjectTrackRef} onScroll={updateSubjectScroll} role="list" aria-label="Required subject submissions" className="class-result-review-subject-track" style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 8, scrollBehavior: "smooth" }}>
                {progress.batches.map((batch) => {
                  const labels = {
                    missing: "Pending / Not Submitted",
                    draft: "Draft",
                    submitted: "Submitted",
                    rejected: "Returned for Correction",
                    approved: "Previously Approved",
                  };
                  return (
                    <article
                      key={batch.subject_id}
                      role="listitem"
                      className="result-card class-result-review-subject"
                      style={{ flex: "0 0 190px", margin: 0 }}
                    >
                      <h3>{batch.subject_name}</h3>
                      <p>{labels[batch.status]}</p>
                    </article>
                  );
                })}
              </div>
                {subjectScroll.right && <button type="button" aria-label="Scroll subjects right" onClick={() => scrollSubjects(1)}><ChevronRight size={18} /></button>}
              </div>
              {!allSubjectsSubmitted && (
                <p>
                  Results compile automatically after every required subject
                  submits complete scores. Missing scores are never treated as zero.
                </p>
              )}
              {allSubjectsSubmitted && loading && (
                <p role="status">
                  All required subjects are submitted. Loading the compiled result…
                </p>
              )}
              {allSubjectsSubmitted && noCompiledVersion && !loading &&
                automaticReviewAttempt.current === selectedPeriodKey && (
                  <div role="alert">
                    <p>
                      No compiled result version is available yet. Retry the
                      authorized result check or contact support if the problem continues.
                    </p>
                    <button type="button" onClick={() => void loadReview()} disabled={loading}>
                      Retry
                    </button>
                  </div>
                )}
            </>
          ) : (
            <p>No required subject submissions are available.</p>
          )}
        </section>
      )}

      {error && <p className="class-result-review-error" role="alert">{error}</p>}
      {signatureError && (
        <p className="class-result-review-error" role="alert">{signatureError}</p>
      )}
      {role === "teacher" && allSubjectsSubmitted && error && !loading && (
        <button type="button" onClick={() => void loadReview()}>
          Retry
        </button>
      )}

      {review && selectedChoice && (
        <>
          <section className="result-card class-result-review-summary" aria-label="Compiled result details">
            <div><span>Class</span><strong>{selectedChoice.className}</strong></div>
            <div><span>Period</span><strong>{selectedChoice.sessionName} / {selectedChoice.termName}</strong></div>
            <div><span>Version</span><strong>{review.version.version_number}</strong></div>
            <div><span>Status</span><strong>{friendlyVersionStatus(review.version.status)}</strong></div>
            <div><span>Students</span><strong>{students.length}</strong></div>
          </section>
          <section className="result-card class-result-review-data" aria-label="Compiled student results">
            <div className="class-result-review-table-heading">
              <h2>Class Results ({selectedChoice.className})</h2>
              <div>
                <label className="sr-only" htmlFor="class-result-preview-student">Select student for report card preview</label>
                <select id="class-result-preview-student" value={studentId} onChange={(event) => setStudentId(event.target.value)} disabled={students.length === 0}>
                  {students.map((item) => <option key={item.student.id} value={item.student.id}>{item.student.name}{item.admission_number ? ` (${item.admission_number})` : ""}</option>)}
                </select>
                <button type="button" onClick={() => setPreviewOpen(true)} disabled={!studentId}><Eye size={16} /> Preview Report Card <ChevronRight size={16} /></button>
              </div>
            </div>
            <div className="class-result-review-table-scroll"><table className="class-result-review-table">
              <thead><tr><th scope="col">S/N</th><th scope="col">Admission No.</th><th scope="col">Student Name</th><th scope="col">Total</th><th scope="col">Average</th><th scope="col">Position</th><th scope="col">Remark</th><th scope="col">Report Card</th></tr></thead>
              <tbody>{pageStudents.map((item,index)=><tr key={item.student.id}><td>{(currentPage-1)*PAGE_SIZE+index+1}</td><td>{item.admission_number || "—"}</td><th scope="row">{item.student.name}</th><td>{item.total_score.toFixed(2)}</td><td>{item.average_score.toFixed(2)}</td><td>{item.class_position}</td><td><label className="sr-only" htmlFor={`class-result-remark-${item.student.id}`}>Remark for {item.student.name}</label><textarea id={`class-result-remark-${item.student.id}`} value={remarks[item.student.id] ?? ""} onChange={(event)=>setRemarks((current)=>({...current,[item.student.id]:event.target.value}))} rows={2} maxLength={2000} disabled={!canEditRemarks || saving}/></td><td><button type="button" onClick={()=>{setStudentId(item.student.id);setPreviewOpen(true)}}><Eye size={16}/> Preview</button></td></tr>)}{students.length===0&&<tr><td colSpan={8}>No students are included in this compiled version.</td></tr>}</tbody>
            </table></div>
            <div className="class-result-review-pagination"><span>Showing {students.length?(currentPage-1)*PAGE_SIZE+1:0}–{Math.min(currentPage*PAGE_SIZE,students.length)} of {students.length} students</span><div><button type="button" onClick={()=>setCurrentPage((p)=>Math.max(1,p-1))} disabled={currentPage<=1}><ChevronLeft size={16}/> Previous</button><span>Page {currentPage} of {totalPages}</span><button type="button" onClick={()=>setCurrentPage((p)=>Math.min(totalPages,p+1))} disabled={currentPage>=totalPages}>Next <ChevronRight size={16}/></button></div></div>
            {success&&<p role="status"><CheckCircle2 size={16}/> {success}</p>}
            {canEditRemarks&&<button type="button" onClick={()=>void saveRemarks()} disabled={saving||!remarksDirty||students.length===0}>{saving?"Saving…":"Save individual remarks"}</button>}
            {role==="teacher"&&versionStatus==="compiled"&&<div>{!remarksComplete&&<p>Enter an individual remark for every student before signing.</p>}{remarksDirty&&remarksComplete&&<p>Save all remarks before signing.</p>}<button type="button" onClick={()=>{if(studentId)setPreviewOpen(true)}} disabled={!studentId}><Eye size={16}/> Preview report card</button><button type="button" onClick={()=>setSignConfirmationOpen(true)} disabled={!canSign}>Sign and forward to Administrator</button></div>}
            {role==="teacher"&&versionStatus==="class_teacher_signed"&&<p role="status">This version is awaiting Administrator review.</p>}
            {role==="teacher"&&versionStatus==="returned"&&<p role="status">This version was returned. Correct subject submissions and compile a new result version before signing.</p>}
            {role==="teacher"&&versionStatus==="superseded"&&<p role="status">This version has been superseded. Compile and review the latest version.</p>}
          </section>
          <section className="result-card class-result-review-admin-review">
            {adminCanDecide && (
              <div className="class-result-review-admin-actions">
                {!remarksComplete && (
                  <p>Enter an individual Administrator remark for every student before approval.</p>
                )}
                {remarksDirty && remarksComplete && (
                  <p>Save all Administrator remarks before approval.</p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (canApprove) {
                      void runVersionAction(() => approveClassResult(review.version.id));
                    }
                  }}
                  disabled={!canApprove}
                >
                  Approve and sign
                </button>
              </div>
            )}
            {role === "admin" &&
              (versionStatus === "compiled" || versionStatus === "class_teacher_signed") && (
                <>
                  {progressError && <p role="alert">{progressError}</p>}
                  <button
                    type="button"
                    disabled={!adminCanReturn || saving || returnableSubjects.length === 0}
                    onClick={() => {
                      setReturnSubjectIds([]);
                      setReturnReason("");
                      setError("");
                      setReturnConfirmationOpen(true);
                    }}
                  >
                    Return for correction
                  </button>
                </>
              )}
          </section>

        </>
      )}
      {returnConfirmationOpen && review && selectedChoice && (
        <div className="class-result-review-modal-backdrop" role="presentation">
          <section
            className="class-result-review-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="class-result-return-title"
          >
            <h2 id="class-result-return-title">Return subjects for correction?</h2>
            <dl>
              <div><dt>Class</dt><dd>{selectedChoice.className}</dd></div>
              <div><dt>Academic session</dt><dd>{selectedChoice.sessionName}</dd></div>
              <div><dt>Term</dt><dd>{selectedChoice.termName}</dd></div>
              <div><dt>Result version</dt><dd>{review.version.version_number}</dd></div>
            </dl>
            <p>Only selected subjects will reopen. Their teachers must correct and resubmit them before a fresh version is compiled.</p>
            <fieldset disabled={saving}>
              <legend>Select subjects requiring correction</legend>
              {returnableSubjects.map((batch) => (
                <div key={batch.subject_id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={returnSubjectIds.includes(batch.subject_id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setReturnSubjectIds((current) =>
                          checked
                            ? [...current, batch.subject_id]
                            : current.filter((id) => id !== batch.subject_id),
                        );
                      }}
                    />
                    {batch.subject_name} — {batch.status === "approved" ? "Approved" : "Submitted"}
                  </label>
                </div>
              ))}
            </fieldset>
            <label htmlFor="class-result-return-reason">Correction reason (required)</label>
            <textarea
              id="class-result-return-reason"
              value={returnReason}
              onChange={(event) => setReturnReason(event.target.value)}
              maxLength={2000}
              rows={3}
              required
              disabled={saving}
            />
            {error && <p role="alert">{error}</p>}
            <footer>
              <button type="button" disabled={saving} onClick={() => setReturnConfirmationOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirmReturn}
                onClick={async () => {
                  if (!canConfirmReturn) return;
                  const returned = await runVersionAction(() =>
                    returnClassResult(review.version.id, returnReason, returnSubjectIds),
                  );
                  if (returned) setReturnConfirmationOpen(false);
                }}
              >
                {saving ? "Returning…" : "Confirm Return"}
              </button>
            </footer>
          </section>
        </div>
      )}
      {previewOpen && review && selectedChoice && (
        <div className="class-result-review-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
          <section className="class-result-review-modal" role="dialog" aria-modal="true" aria-labelledby="class-result-preview-title">
            <header><div><h2 id="class-result-preview-title">Report Card Preview</h2><span className="class-result-review-draft-badge">DRAFT — NOT OFFICIAL</span></div><button type="button" onClick={() => setPreviewOpen(false)} aria-label="Close report card preview"><X size={20} /></button></header>
            {studentId && school ? <PDFViewer className="class-result-review-pdf" aria-label="Draft report card PDF preview" showToolbar><ReportCardPdf source="review" review={review} studentId={studentId} school={school} logoSrc={logoSrc} signatureImages={signatureImages ?? undefined} period={{ className: selectedChoice.className, sessionName: selectedChoice.sessionName, termName: selectedChoice.termName }} draft={true} /></PDFViewer> : <p>{students.length === 0 ? "This compiled version has no students." : "Loading school branding…"}</p>}
          </section>
        </div>
      )}

      {signConfirmationOpen && review && selectedChoice && (
        <div className="class-result-review-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSignConfirmationOpen(false); }}>
          <section className="class-result-review-confirm" role="dialog" aria-modal="true" aria-labelledby="class-result-sign-title">
            <h2 id="class-result-sign-title">Sign and forward class results?</h2>
            <p>This records your authenticated sign-off for this compiled version and forwards it to the Administrator.</p>
            <dl><div><dt>Class</dt><dd>{selectedChoice.className}</dd></div><div><dt>Academic period</dt><dd>{selectedChoice.sessionName} / {selectedChoice.termName}</dd></div><div><dt>Result version</dt><dd>{review.version.version_number}</dd></div><div><dt>Students</dt><dd>{students.length}</dd></div><div><dt>Subject submissions</dt><dd>{submittedSubjectCount} of {progress?.batches.length ?? 0} submitted</dd></div><div><dt>Individual remarks</dt><dd>{remarksSaved ? "Complete and saved" : "Incomplete or unsaved"}</dd></div></dl>
            {error && <p role="alert">{error}</p>}
            <footer><button type="button" onClick={() => setSignConfirmationOpen(false)} disabled={saving}>Cancel</button><button type="button" onClick={() => void confirmClassTeacherSign()} disabled={!canSign || saving}>{saving ? "Signing…" : "Confirm sign and forward"}</button></footer>
          </section>
        </div>
      )}
    </main>
  );
}
