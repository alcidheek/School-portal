import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  BookOpen, Eye, Info, Layers, RefreshCw, Search, UsersRound,
} from "lucide-react";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import {
  getTeacherSubjects,
  type TeacherSubjectsData,
} from "../../services/teacherSubjectService";
import "./TeacherSubjects.css";

const PAGE_SIZE = 10;

type SubjectData = {
  period: TeacherAcademicPeriod;
  subjects: TeacherSubjectsData;
};

export default function TeacherSubjects() {
  const [data, setData] = useState<SubjectData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setData(null);
    setPage(1);

    async function load() {
      try {
        const period = await getTeacherActivePeriod();
        const subjects = await getTeacherSubjects(period);
        if (!cancelled) setData({ period, subjects });
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load your assigned subjects.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [revision]);

  const query = search.trim().toLowerCase();
  const assignments = data?.subjects.assignments ?? [];
  const filtered = assignments.filter((item) =>
    item.subject.name.toLowerCase().includes(query) ||
    item.class.name.toLowerCase().includes(query),
  );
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

  const summaries = data ? [
    { label: "Subjects", value: data.subjects.subject_count, icon: BookOpen },
    { label: "Subject Classes", value: data.subjects.assignment_count, icon: Layers },
    { label: "Total Students", value: data.subjects.student_count, icon: UsersRound },
  ] : [];

  return (
    <main className="teacher-subjects">
      <header className="teacher-subjects__header">
        <div className="teacher-subjects__heading">
          <BookOpen size={30} aria-hidden="true" />
          <div>
            <h1>My Subjects</h1>
            <p>Subjects and classes assigned to you for the current term.</p>
          </div>
        </div>
        <button
          className="teacher-subjects__button"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw size={16} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {error && (
        <p className="teacher-subjects__error" role="alert">{error}</p>
      )}

      <div className="teacher-subjects__period" aria-label="Active academic period">
        <Info size={16} aria-hidden="true" />
        {data ? (
          <>
            <span>Academic Session: {data.period.academic_session_name}</span>
            <span>Term: {termName}</span>
          </>
        ) : (
          <span>{loading ? "Loading active academic period…" : "Academic period unavailable."}</span>
        )}
      </div>

      {data && (
        <section className="teacher-subjects__summary" aria-label="Assignment summary">
          {summaries.map(({ label, value, icon: Icon }) => (
            <article className="teacher-subjects__card" key={label}>
              <Icon size={26} aria-hidden="true" />
              <div><span>{label}</span><strong>{value}</strong></div>
            </article>
          ))}
        </section>
      )}

      <section className="teacher-subjects__panel" aria-labelledby="subject-classes-title">
        <header className="teacher-subjects__toolbar">
          <h2 id="subject-classes-title">My Subject Classes</h2>
          <label className="teacher-subjects__search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search by subject or class"
              placeholder="Search by subject or class..."
              value={search}
              disabled={!data}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
        </header>

        {loading ? (
          <p className="teacher-subjects__message" role="status">
            Loading your subject assignments…
          </p>
        ) : !data ? (
          <p className="teacher-subjects__message">
            Your assignments could not be loaded. Use Refresh to try again.
          </p>
        ) : !assignments.length ? (
          <p className="teacher-subjects__message">
            You have no Subject Teacher assignments in the active academic period.
          </p>
        ) : (
          <>
            <div className="teacher-subjects__scroll">
              <table className="teacher-subjects__table">
                <thead>
                  <tr>
                    <th scope="col">S/N</th>
                    <th scope="col">Subject</th>
                    <th scope="col">Class</th>
                    <th scope="col">Students</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item, index) => (
                    <tr key={`${item.subject.id}:${item.class.id}`}>
                      <td>{(currentPage - 1) * PAGE_SIZE + index + 1}</td>
                      <th scope="row">{item.subject.name}</th>
                      <td>{item.class.name}</td>
                      <td>{item.student_count}</td>
                      <td>
                        <Link
                          className="teacher-subjects__view"
                          to={`/teacher/students?class_id=${encodeURIComponent(item.class.id)}`}
                          aria-label={`View students in ${item.class.name} for ${item.subject.name}`}
                        >
                          <Eye size={15} aria-hidden="true" /> View Students
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {!visible.length && (
                    <tr><td colSpan={5}>
                      <p className="teacher-subjects__message">
                        No assignments match your search.
                      </p>
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>

            <footer className="teacher-subjects__pagination">
              <span>
                Showing {filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0}
                –{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} assignments
              </span>
              {totalPages > 1 && (
                <nav className="teacher-subjects__pages" aria-label="Assignment pages">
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
