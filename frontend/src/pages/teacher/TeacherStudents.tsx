import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, Eye, GraduationCap, RefreshCw, Search, X } from "lucide-react";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import {
  exportTeacherStudents,
  getTeacherStudentClasses,
  getTeacherStudentRoster,
  type TeacherStudent,
  type TeacherStudentClass,
  type TeacherStudentRosterResponse,
} from "../../services/teacherStudentService";
import "./TeacherStudents.css";

type ClassData = {
  period: TeacherAcademicPeriod;
  classes: TeacherStudentClass[];
};

const roleName = (role: TeacherStudentClass["assignment_role"]) =>
  role === "CLASS_TEACHER" ? "Class Teacher" : "Subject Teacher";

const recorded = (value?: string) => value?.trim() || "Not recorded.";

export default function TeacherStudents() {
  const [searchParams] = useSearchParams();
  const requestedClassId = searchParams.get("class_id") ?? "";
  const [classData, setClassData] = useState<ClassData | null>(null);
  const [classesLoading, setClassesLoading] = useState(true);
  const [classesError, setClassesError] = useState("");
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data: TeacherStudentRosterResponse;
  } | null>(null);
  const [rosterError, setRosterError] = useState({ key: "", message: "" });
  const [detail, setDetail] = useState<{ key: string; student: TeacherStudent } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const modalRef = useRef<HTMLElement>(null);

  const key = JSON.stringify([
    revision, classData?.period.academic_session_id,
    classData?.period.term_id, classId, search, status, page,
  ]);
  const currentKey = useRef(key);
  currentKey.current = key;

  useEffect(() => {
    let cancelled = false;
    setClassesLoading(true);
    setClassesError("");
    setClassData(null);
    setResult(null);
    setDetail(null);

    async function loadClasses() {
      try {
        const period = await getTeacherActivePeriod();
        const response = await getTeacherStudentClasses(period);
        if (response.academic_session_id !== period.academic_session_id ||
            response.term_id !== period.term_id ||
            !Array.isArray(response.classes)) {
          throw new Error("The academic period changed. Refresh the student list.");
        }
        if (cancelled) return;
        setClassData({ period, classes: response.classes });
        setClassId((current) => {
          if (requestedClassId &&
              response.classes.some((item) => item.id === requestedClassId)) {
            return requestedClassId;
          }
          return response.classes.some((item) => item.id === current)
            ? current : response.classes[0]?.id ?? "";
        });
        if (requestedClassId) {
          setPage(1);
          setSearch("");
          setStatus("all");
        }
      } catch (cause) {
        if (!cancelled) {
          setClassesError(cause instanceof Error ? cause.message : "Unable to load assigned classes.");
        }
      } finally {
        if (!cancelled) setClassesLoading(false);
      }
    }
    void loadClasses();
    return () => { cancelled = true; };
  }, [revision, requestedClassId]);

  useEffect(() => {
    setDetail(null);
    setExportError("");
    if (!classData || !classId) return;
    let cancelled = false;
    setRosterError({ key, message: "" });

    async function loadRoster() {
      try {
        const response = await getTeacherStudentRoster(classId, classData!.period, {
          search, status, page, page_size: 10,
        });
        if (response.class.id !== classId ||
            response.academic_session_id !== classData!.period.academic_session_id ||
            response.term_id !== classData!.period.term_id ||
            !Array.isArray(response.students)) {
          throw new Error("The student response did not match the selected class.");
        }
        if (!cancelled) setResult({ key, data: response });
      } catch (cause) {
        if (!cancelled) {
          setResult(null);
          setRosterError({
            key,
            message: cause instanceof Error ? cause.message : "Unable to load students.",
          });
        }
      }
    }
    void loadRoster();
    return () => { cancelled = true; };
  }, [classData, classId, search, status, page, key]);

  const roster = !classesLoading && result?.key === key ? result.data : null;
  const selectedClass = roster?.class ??
    classData?.classes.find((item) => item.id === classId);
  const canViewPhones = roster?.class.assignment_role === "CLASS_TEACHER";
  const visibleDetail = roster && detail?.key === key ? detail.student : null;
  const error = rosterError.key === key ? rosterError.message : "";
  const totalPages = roster ? Math.max(1, Math.ceil(roster.total / roster.page_size)) : 1;
  const activePage = roster?.page ?? 1;
  const firstPage = Math.max(1, Math.min(activePage - 2, totalPages - 4));
  const pageNumbers = Array.from(
    { length: Math.min(5, totalPages) },
    (_, index) => firstPage + index,
  );
  const termName = classData?.period.term_name.replaceAll("_", " ").toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

  useEffect(() => {
    if (!visibleDetail) return;
    const previous = document.activeElement as HTMLElement | null;
    const close = modalRef.current?.querySelector<HTMLButtonElement>("button");
    close?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetail(null);
      if (event.key === "Tab") {
        event.preventDefault();
        close?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, [visibleDetail]);

  async function exportList() {
    if (!classData || !roster || exporting) return;
    const requestedKey = key;
    setExporting(true);
    setExportError("");
    try {
      const blob = await exportTeacherStudents(classId, classData.period, { search, status });
      if (currentKey.current !== requestedKey) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `students-${classId}.csv`;
        document.body.append(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (cause) {
      if (currentKey.current === requestedKey) {
        setExportError(cause instanceof Error ? cause.message : "Unable to export students.");
      }
    } finally {
      setExporting(false);
    }
  }

  return (
    <main className="teacher-students">
      <header className="teacher-students__header">
        <div className="teacher-students__heading">
          <GraduationCap size={30} aria-hidden="true" />
          <div><h1>My Students</h1><p>View students in your assigned classes.</p></div>
        </div>
        <button className="teacher-students__secondary"
          disabled={classesLoading} onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>

      {classesError && <p className="teacher-students__error" role="alert">{classesError}</p>}
      {classesLoading && <p className="teacher-students__message" role="status">Loading assigned classes…</p>}

      {classData && (
        <>
          <nav className="teacher-students__classes" aria-label="Assigned classes">
            {classData.classes.map((item) => {
              const current = item.id === classId && roster ? roster.class : item;
              return (
                <button key={item.id} className="teacher-students__class"
                  aria-pressed={item.id === classId}
                  onClick={() => { setClassId(item.id); setPage(1); setSearch(""); setStatus("all"); }}>
                  <strong>{current.name} ({current.student_count})</strong>
                  <small>{roleName(current.assignment_role)}</small>
                </button>
              );
            })}
          </nav>

          {!classData.classes.length && (
            <p className="teacher-students__message">You have no assigned classes in the active academic period.</p>
          )}

          {selectedClass && (
            <>
              <dl className="teacher-students__info">
                <div><dt>Class</dt><dd>{selectedClass.name}</dd></div>
                <div><dt>Assignment</dt><dd>{roleName(selectedClass.assignment_role)}</dd></div>
                <div><dt>Academic Session</dt><dd>{classData.period.academic_session_name}</dd></div>
                <div><dt>Term</dt><dd>{termName}</dd></div>
                <div><dt>Total Students</dt><dd>{selectedClass.student_count}</dd></div>
              </dl>

              <section className="teacher-students__panel" aria-label="Student roster">
                <div className="teacher-students__toolbar">
                  <label className="teacher-students__search">
                    <Search size={18} aria-hidden="true" />
                    <input type="search" aria-label="Search students by name or admission number"
                      placeholder="Search name or admission number…"
                      maxLength={200} value={search}
                      onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                  </label>
                  <select aria-label="Account status" value={status}
                    onChange={(event) => {
                      setStatus(event.target.value as typeof status);
                      setPage(1);
                    }}>
                    <option value="all">All Students</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                  <button className="teacher-students__primary"
                    disabled={!roster || exporting} onClick={() => void exportList()}>
                    <Download size={16} /> {exporting ? "Exporting…" : "Export List"}
                  </button>
                </div>

                {exportError && <p className="teacher-students__error" role="alert">{exportError}</p>}
                {error ? <p className="teacher-students__error" role="alert">{error}</p> : !roster ? (
                  <p className="teacher-students__message" role="status">Loading students…</p>
                ) : (
                  <>
                    <div className="teacher-students__scroll">
                      <table className="teacher-students__table">
                        <thead><tr>
                          <th scope="col">S/N</th><th scope="col">Student Name</th>
                          <th scope="col">Admission No.</th>
                          {canViewPhones && <><th scope="col">Student Phone</th><th scope="col">Guardian Phone</th></>}
                          <th scope="col">Account Status</th><th scope="col">Actions</th>
                        </tr></thead>
                        <tbody>
                          {roster.students.map((student, index) => (
                            <tr key={student.id}>
                              <td>{(roster.page - 1) * roster.page_size + index + 1}</td>
                              <th scope="row">{student.name}</th>
                              <td>{recorded(student.admission_number)}</td>
                              {canViewPhones && <><td>{recorded(student.phone)}</td><td>{recorded(student.guardian_phone)}</td></>}
                              <td><span className={`teacher-students__badge${student.is_active ? "" : " teacher-students__badge--inactive"}`}>
                                {student.is_active ? "Active" : "Inactive"}
                              </span></td>
                              <td><button className="teacher-students__view"
                                aria-label={`View ${student.name}`}
                                onClick={() => setDetail({ key, student })}>
                                <Eye size={15} /> View
                              </button></td>
                            </tr>
                          ))}
                          {!roster.students.length && <tr><td colSpan={canViewPhones ? 7 : 5}>
                            <p className="teacher-students__message">No students match the current selection.</p>
                          </td></tr>}
                        </tbody>
                      </table>
                    </div>
                    <footer className="teacher-students__pagination">
                      <span>Showing {roster.total ? (roster.page - 1) * roster.page_size + 1 : 0}–{
                        Math.min(roster.page * roster.page_size, roster.total)
                      } of {roster.total} students</span>
                      <nav className="teacher-students__pages" aria-label="Student pages">
                        <button disabled={activePage <= 1} onClick={() => setPage(activePage - 1)}>Previous</button>
                        {pageNumbers.map((number) => (
                          <button key={number} aria-current={number === activePage ? "page" : undefined}
                            onClick={() => setPage(number)}>{number}</button>
                        ))}
                        <button disabled={activePage >= totalPages} onClick={() => setPage(activePage + 1)}>Next</button>
                      </nav>
                    </footer>
                  </>
                )}
              </section>
            </>
          )}
        </>
      )}

      {visibleDetail && roster && classData && (
        <div className="teacher-students__overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDetail(null);
        }}>
          <section className="teacher-students__modal" ref={modalRef}
            role="dialog" aria-modal="true" aria-labelledby="teacher-student-detail-title">
            <header>
              <h2 id="teacher-student-detail-title">Student Details</h2>
              <button className="teacher-students__secondary" aria-label="Close student details"
                onClick={() => setDetail(null)}><X size={18} /></button>
            </header>
            <dl>
              <div><dt>Full Name</dt><dd>{visibleDetail.name}</dd></div>
              <div><dt>Admission No.</dt><dd>{recorded(visibleDetail.admission_number)}</dd></div>
              <div><dt>Class</dt><dd>{roster.class.name}</dd></div>
              <div><dt>Academic Session</dt><dd>{classData.period.academic_session_name}</dd></div>
              <div><dt>Term</dt><dd>{termName}</dd></div>
              <div><dt>Enrollment</dt><dd>Enrolled in this class and term</dd></div>
              <div><dt>Account Status</dt><dd>{visibleDetail.is_active ? "Active" : "Inactive"}</dd></div>
              {canViewPhones && <>
                <div><dt>Student Phone</dt><dd>{recorded(visibleDetail.phone)}</dd></div>
                <div><dt>Guardian Phone</dt><dd>{recorded(visibleDetail.guardian_phone)}</dd></div>
              </>}
            </dl>
          </section>
        </div>
      )}
    </main>
  );
}
