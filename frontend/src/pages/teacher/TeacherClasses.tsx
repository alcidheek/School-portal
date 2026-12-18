import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, Search, UsersRound } from "lucide-react";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import { getTeacherStudentClasses } from "../../services/teacherStudentService";
import { getTeacherSubjects } from "../../services/teacherSubjectService";
import {
  buildClassAssignments,
  filterClassAssignments,
  type ClassRoleFilter,
  type TeacherClassAssignment,
} from "./teacherClassesUtils";
import "./TeacherClasses.css";

const PAGE_SIZE = 10;

type ClassData = {
  period: TeacherAcademicPeriod;
  assignments: TeacherClassAssignment[];
};

export default function TeacherClasses() {
  const [data, setData] = useState<ClassData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<ClassRoleFilter>("all");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const period = await getTeacherActivePeriod();
        const classes = await getTeacherStudentClasses(period);
        const subjects = await getTeacherSubjects(period, classes);
        if (!cancelled) {
          setData({
            period,
            assignments: buildClassAssignments(
              classes.classes,
              subjects.assignments,
            ),
          });
        }
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load your assigned classes.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [revision]);

  const assignments = data?.assignments ?? [];
  const filtered = filterClassAssignments(assignments, search, role);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pageNumbers = Array.from(
    { length: Math.min(5, totalPages) },
    (_, index) => firstPage + index,
  );
  const visible = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const termName = data?.period.term_name.replaceAll("_", " ").toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

  return (
    <main className="teacher-classes">
      <header className="teacher-classes__header">
        <div className="teacher-classes__heading">
          <UsersRound size={30} aria-hidden="true" />
          <div>
            <h1>My Classes</h1>
            <p>View your assigned classes and manage class-related activities.</p>
          </div>
        </div>
        <div className="teacher-classes__period" aria-label="Active academic period">
          {data
            ? `${data.period.academic_session_name} • ${termName}`
            : loading
              ? "Loading active academic period…"
              : "Academic period unavailable."}
        </div>
      </header>

      {error && (
        <div className="teacher-classes__error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => {
            setLoading(true);
            setError("");
            setData(null);
            setRevision((value) => value + 1);
          }}>
            Retry
          </button>
        </div>
      )}

      <section className="teacher-classes__panel" aria-labelledby="classes-title">
        <div className="teacher-classes__toolbar">
          <h2 id="classes-title">
            My Class Assignments{data ? ` (${assignments.length})` : ""}
          </h2>
          <div className="teacher-classes__filters">
            <label className="teacher-classes__search">
              <Search size={18} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search classes"
                placeholder="Search classes (e.g. JSS 1A, SS 1C)..."
                value={search}
                disabled={!data}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </label>
            <select
              aria-label="Filter by class role"
              value={role}
              disabled={!data}
              onChange={(event) => {
                setRole(event.target.value as ClassRoleFilter);
                setPage(1);
              }}
            >
              <option value="all">All Class Roles</option>
              <option value="class">Class Teacher</option>
              <option value="subject">Subject Teacher</option>
              <option value="both">Both Roles</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="teacher-classes__message" role="status">
            Loading your class assignments…
          </p>
        ) : !data ? (
          <p className="teacher-classes__message">
            Your assignments could not be loaded.
          </p>
        ) : !assignments.length ? (
          <p className="teacher-classes__message">
            You have no assigned classes in the active academic period.
          </p>
        ) : (
          <>
            <div className="teacher-classes__scroll">
              <table className="teacher-classes__table">
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">My Role</th>
                    <th scope="col">Subjects I Teach</th>
                    <th scope="col">Students</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.id}>
                      <th scope="row">{item.name}</th>
                      <td>
                        <div className="teacher-classes__roles">
                          {item.isClassTeacher && (
                            <span className="teacher-classes__badge teacher-classes__badge--class">
                              Class Teacher
                            </span>
                          )}
                          {item.subjects.length > 0 && (
                            <span className="teacher-classes__badge teacher-classes__badge--subject">
                              Subject Teacher
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{item.subjects.join(", ") || "None assigned"}</td>
                      <td>{item.studentCount}</td>
                      <td>
                        <Link
                          className="teacher-classes__view"
                          to={`/teacher/students?class_id=${encodeURIComponent(item.id)}`}
                          aria-label={`View students in ${item.name}`}
                        >
                          <Eye size={15} aria-hidden="true" /> View Students
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {!visible.length && (
                    <tr>
                      <td colSpan={5}>
                        <p className="teacher-classes__message">
                          No classes match your search and role filter.
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <footer className="teacher-classes__pagination">
              <span>
                Showing {filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0}
                –{Math.min(currentPage * PAGE_SIZE, filtered.length)} of{" "}
                {filtered.length} classes
              </span>
              {totalPages > 1 && (
                <nav className="teacher-classes__pages" aria-label="Class pages">
                  <button disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}>
                    Previous
                  </button>
                  {pageNumbers.map((number) => (
                    <button key={number}
                      aria-current={number === currentPage ? "page" : undefined}
                      onClick={() => setPage(number)}>
                      {number}
                    </button>
                  ))}
                  <button disabled={currentPage >= totalPages}
                    onClick={() => setPage(currentPage + 1)}>
                    Next
                  </button>
                </nav>
              )}
            </footer>
          </>
        )}
      </section>
    </main>
  );
}
