import { useEffect, useRef, useState } from "react";
import { BookOpen, CalendarDays, CalendarPlus, CalendarRange, Clock3, GraduationCap, List, UsersRound } from "lucide-react";
import Toast from "../../components/Toast";
import { getAcademicSessions, type AcademicSession } from "../../services/academicService";
import { getClasses, type SchoolClass } from "../../services/classService";
import { getUsers, type AdminUser } from "../../services/adminService";
import { getTimetable, deleteTimetableLesson, type TimetableEntryDetails, type CreateTimetableLessonRequest } from "../../services/timetableService";
import TimetableLessonDialog, { TimetableModal } from "./TimetableLessonDialog";
import useTimetableTerms from "./useTimetableTerms";
import "./Timetable.css";

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const termName = (name?: string) => name?.replaceAll("_", " ") ?? "—";
const timeLabel = (time: string) => time.endsWith(":00") ? time.slice(0, 5) : time;

export default function Timetable() {
  const [viewMode, setViewMode] = useState<"week" | "list">("week");
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [sessionID, setSessionID] = useState("");
  const [termChoice, setTermChoice] = useState("");
  const [classID, setClassID] = useState("");
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [retry, setRetry] = useState(0);
  const [revision, setRevision] = useState(0);
  const { terms, defaultTermID, loading: termsLoading, error: termsError } = useTimetableTerms(sessionID, retry);
  const termID = terms.some(term => term.id === termChoice) ? termChoice : defaultTermID;
  const ready = !!sessionID && !!termID && !!classID && !optionsLoading && !termsLoading;
  const key = `${sessionID}:${termID}:${classID}:${revision}`;
  const [schedule, setSchedule] = useState<{ key: string; lessons: TimetableEntryDetails[]; error: string }>({ key: "", lessons: [], error: "" });
  const [selectedID, setSelectedID] = useState("");
  const [dialog, setDialog] = useState<"add" | "edit" | "delete" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteInFlight = useRef(false);
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState({ message: "", id: 0 });

  useEffect(() => {
    let current = true;
    Promise.all([getAcademicSessions(), getClasses(), getUsers()]).then(([sessionRecords, classRecords, userRecords]) => {
      if (!current) return;
      setSessions(sessionRecords); setClasses(classRecords); setUsers(userRecords);
      setSessionID(previous => sessionRecords.some(session => session.id === previous) ? previous : sessionRecords.find(session => session.is_active)?.id ?? sessionRecords[0]?.id ?? "");
      setOptionsError("");
    }).catch(error => {
      if (current) setOptionsError(error instanceof Error ? error.message : "Unable to load timetable options.");
    }).finally(() => { if (current) setOptionsLoading(false); });
    return () => { current = false; };
  }, [retry]);

  useEffect(() => {
    if (!ready) return;
    let current = true;
    getTimetable({ academic_session_id: sessionID, term_id: termID, class_id: classID }).then(lessons => {
      if (current) setSchedule({ key, lessons, error: "" });
    }).catch(error => {
      if (current) setSchedule({ key, lessons: [], error: error instanceof Error ? error.message : "Unable to load timetable." });
    });
    return () => { current = false; };
  }, [sessionID, termID, classID, key, ready]);

  const loading = ready && schedule.key !== key;
  const lessons = ready && schedule.key === key ? [...schedule.lessons].sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time) || a.id.localeCompare(b.id)) : [];
  const selected = lessons.find(lesson => lesson.id === selectedID);
  const selectedClass = classes.find(item => item.id === classID);
  const selectedSession = sessions.find(item => item.id === sessionID);
  const selectedTerm = terms.find(item => item.id === termID);
  const teacherName = (id: string) => users.find(user => user.id === id)?.full_name ?? "Teacher unavailable";
  const subjectCount = new Set(lessons.map(lesson => lesson.subject_id)).size;
  const teacherCount = new Set(lessons.map(lesson => lesson.teacher_id)).size;
  // Use actual intervals rather than fixed periods or fabricated breaks.
  const intervals = [...new Set(lessons.map(lesson => `${lesson.start_time}|${lesson.end_time}`))].sort();
  const error = optionsError || termsError || (ready && schedule.key === key ? schedule.error : "");
  function resetSelection() { setSelectedID(""); setDialog(null); setDeleteError(""); }
  function saved(context: CreateTimetableLessonRequest) {
    setNotice(previous => ({ message: dialog === "edit" ? "Lesson updated." : "Lesson created.", id: previous.id + 1 }));
    setSessionID(context.academic_session_id); setTermChoice(context.term_id); setClassID(context.class_id);
    resetSelection(); setRevision(value => value + 1);
  }
  async function removeLesson() {
    if (!selected || deleteInFlight.current) return;
    deleteInFlight.current = true; setDeleting(true); setDeleteError("");
    try {
      await deleteTimetableLesson(selected.id);
      setNotice(previous => ({ message: "Lesson deleted.", id: previous.id + 1 }));
      resetSelection(); setRevision(value => value + 1);
    } catch (error) { setDeleteError(error instanceof Error ? error.message : "Unable to delete lesson."); }
    finally { deleteInFlight.current = false; setDeleting(false); }
  }
  const summary = [
    { label: "Total Lessons", value: loading ? "…" : lessons.length, hint: "Scheduled for selected class and term", icon: CalendarDays, color: "blue" },
    { label: "Scheduled Subjects", value: loading ? "…" : subjectCount, hint: "Subjects with scheduled lessons", icon: BookOpen, color: "green" },
    { label: "Assigned Teachers", value: loading ? "…" : teacherCount, hint: "Teachers on the selected timetable", icon: UsersRound, color: "purple" },
    { label: "Selected Class", value: selectedClass?.name ?? "None", hint: "Selected class schedule", icon: GraduationCap, color: "orange" },
  ];

  return <main className="timetable-page">
    {notice.message && <Toast key={notice.id} message={notice.message} kind="success" />}
    <header className="timetable-banner"><div><h1>Timetable Management</h1><p>Create and manage the school timetable for academic sessions, terms, and classes.</p></div><BookOpen className="timetable-banner-icon" aria-hidden="true" /></header>
    <section className="timetable-stats" aria-label="Timetable summary">{summary.map(({ label, value, hint, icon: Icon, color }) => <article className="timetable-stat-card" key={label}><div className={`timetable-stat-icon ${color}`}><Icon size={27} /></div><div><span>{label}</span><strong className={label === "Selected Class" ? "timetable-selected-class" : ""}>{value}</strong><small>{hint}</small></div></article>)}</section>
    <section className="timetable-toolbar" aria-label="Timetable filters">
      <div className="timetable-filters">
        <label>Academic Session<select disabled={optionsLoading} value={sessionID} onChange={event => { setSessionID(event.target.value); setTermChoice(""); setClassID(""); resetSelection(); }}><option value="">{optionsLoading ? "Loading sessions…" : "Select session"}</option>{sessions.map(session => <option key={session.id} value={session.id}>{session.name}{session.is_active ? " (Active)" : ""}</option>)}</select></label>
        <label>Term<select disabled={termsLoading || !terms.length} value={termID} onChange={event => { setTermChoice(event.target.value); resetSelection(); }}><option value="">{termsLoading ? "Loading terms…" : "Select term"}</option>{terms.map(term => <option key={term.id} value={term.id}>{termName(term.name)}{term.is_active ? " (Active)" : ""}</option>)}</select></label>
        <label>Class<select disabled={optionsLoading} value={classID} onChange={event => { setClassID(event.target.value); resetSelection(); }}><option value="">Select class</option>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      <button className="timetable-add-button" type="button" disabled={!ready || !!optionsError || !!termsError} onClick={() => setDialog("add")}><CalendarPlus size={19} />Add Lesson</button>
    </section>
    {error && <div className="timetable-error" role="alert">{error} <button type="button" onClick={() => { if (optionsError || termsError) { setOptionsLoading(true); setRetry(value => value + 1); } setRevision(value => value + 1); }}>Retry</button></div>}
    {optionsLoading && <p role="status">Loading timetable options…</p>}
    {!optionsLoading && !optionsError && !sessions.length && <p>No academic sessions exist. Create one in Academic Sessions &amp; Terms.</p>}
    {!optionsLoading && !optionsError && !classes.length && <p>No classes exist. Create a class to schedule lessons.</p>}
    {sessionID && !termsLoading && !termsError && !terms.length && <p>No terms exist for this academic session.</p>}
    <section className="timetable-content">
      <div className="timetable-main-panel">
        <div className="timetable-panel-header"><div className="timetable-panel-heading"><div className="timetable-heading-icon"><CalendarRange size={23} /></div><div><h2>{viewMode === "week" ? "Weekly Timetable" : "Lesson List"}</h2><p>{selectedClass ? `${selectedClass.name} · ${selectedSession?.name ?? ""} · ${termName(selectedTerm?.name)} · Africa/Lagos` : "Select a class and term to view its schedule"}</p></div></div>
          <div className="timetable-view-toggle" aria-label="Timetable view"><button type="button" className={viewMode === "week" ? "active" : ""} onClick={() => setViewMode("week")} aria-pressed={viewMode === "week"}><CalendarDays size={16} />Week View</button><button type="button" className={viewMode === "list" ? "active" : ""} onClick={() => setViewMode("list")} aria-pressed={viewMode === "list"}><List size={16} />List View</button></div>
        </div>
        {loading ? <div className="timetable-list-empty" role="status">Loading timetable…</div> : lessons.length === 0 ? <div className="timetable-list-empty"><CalendarDays size={34} /><h3>{error ? "Timetable unavailable" : "No lessons to display"}</h3><p>{ready ? "Add a lesson to this class and term, or choose another selection." : "Select an academic session, term and class to view scheduled lessons."}</p></div> : viewMode === "week" ? <div className="timetable-grid-scroll"><table className="timetable-week-grid"><caption className="timetable-sr-only">Actual lesson intervals in Africa/Lagos; row heights do not represent duration.</caption><thead><tr><th scope="col">Time</th>{weekdays.map(day => <th scope="col" key={day}>{day}</th>)}</tr></thead><tbody>{intervals.map(interval => {
          const [start, end] = interval.split("|");
          return <tr key={interval}><th scope="row">{timeLabel(start)} – {timeLabel(end)}</th>{weekdays.map((day, index) => <td key={day}>{lessons.filter(lesson => lesson.day_of_week === index + 1 && lesson.start_time === start && lesson.end_time === end).map(lesson => <button key={lesson.id} type="button" className={`timetable-lesson-card tone-${index % 3}${lesson.id === selectedID ? " selected" : ""}`} onClick={() => setSelectedID(lesson.id)} aria-label={`${day} ${lesson.subject_name}, ${timeLabel(start)} to ${timeLabel(end)}`}><strong>{lesson.subject_name}</strong><span>{teacherName(lesson.teacher_id)}</span><span>{lesson.class_name}</span><small>{timeLabel(start)} – {timeLabel(end)}</small></button>)}</td>)}</tr>;
        })}</tbody></table></div> : <div className="timetable-grid-scroll"><table className="timetable-list-table"><thead><tr>{["Day", "Start time", "End time", "Subject", "Teacher", "Class", "Actions"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{lessons.map(lesson => <tr key={lesson.id}><td>{weekdays[lesson.day_of_week - 1]}</td><td>{timeLabel(lesson.start_time)}</td><td>{timeLabel(lesson.end_time)}</td><td><button className="timetable-text-button" onClick={() => setSelectedID(lesson.id)}>{lesson.subject_name}</button></td><td>{teacherName(lesson.teacher_id)}</td><td>{lesson.class_name}</td><td><div className="timetable-row-actions"><button type="button" aria-label={`Edit ${lesson.subject_name}`} onClick={() => { setSelectedID(lesson.id); setDialog("edit"); }}>Edit</button><button type="button" aria-label={`Delete ${lesson.subject_name}`} onClick={() => { setSelectedID(lesson.id); setDeleteError(""); setDialog("delete"); }}>Delete</button></div></td></tr>)}</tbody></table></div>}
      </div>
      <aside className="timetable-side-panel"><div className="timetable-side-heading"><CalendarDays size={21} /><div><h3>Lesson Details</h3><p>Selected class schedule</p></div></div>
        {selected ? <div className="timetable-lesson-details"><h4>{selected.subject_name}</h4><p>{teacherName(selected.teacher_id)}</p><p>{selected.class_name} · {weekdays[selected.day_of_week - 1]}</p><p>{timeLabel(selected.start_time)} – {timeLabel(selected.end_time)}</p><div className="timetable-row-actions"><button type="button" onClick={() => setDialog("edit")}>Edit Lesson</button><button type="button" onClick={() => { setDeleteError(""); setDialog("delete"); }}>Delete Lesson</button></div></div> : <div className="timetable-side-empty"><Clock3 size={28} /><p>{lessons.length ? "Select a lesson to view details and manage it." : "No lesson selected."}</p></div>}
        <div className="timetable-side-divider" /><div className="timetable-side-heading"><BookOpen size={21} /><div><h3>Timetable Summary</h3><p>Current selection</p></div></div><dl className="timetable-summary">{[["Total Lessons", loading ? "…" : lessons.length], ["Subjects", loading ? "…" : subjectCount], ["Teachers", loading ? "…" : teacherCount], ["Class", selectedClass?.name ?? "—"], ["Academic Session", selectedSession?.name ?? "—"], ["Term", termName(selectedTerm?.name)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </aside>
    </section>
    {(dialog === "add" || (dialog === "edit" && selected)) && <TimetableLessonDialog sessions={sessions} classes={classes} users={users} initial={dialog === "edit" && selected ? { academic_session_id: selected.academic_session_id, term_id: selected.term_id, class_id: selected.class_id, subject_id: selected.subject_id, teacher_id: selected.teacher_id, day_of_week: selected.day_of_week, start_time: selected.start_time, end_time: selected.end_time } : { academic_session_id: sessionID, term_id: termID, class_id: classID, subject_id: "", teacher_id: "", day_of_week: 1, start_time: "", end_time: "" }} lesson={dialog === "edit" ? selected : undefined} close={() => setDialog(null)} saved={saved} />}
    {dialog === "delete" && selected && <TimetableModal title="Delete Lesson" busy={deleting} close={() => setDialog(null)}><p>Delete {selected.subject_name} with {selected.class_name} on {weekdays[selected.day_of_week - 1]}, {timeLabel(selected.start_time)} – {timeLabel(selected.end_time)}?</p><p>Teacher: {teacherName(selected.teacher_id)}</p>{deleteError && <p className="timetable-error" role="alert">{deleteError}</p>}<div className="timetable-modal-actions"><button type="button" disabled={deleting} onClick={() => setDialog(null)}>Cancel</button><button className="timetable-danger-button" type="button" disabled={deleting} onClick={() => void removeLesson()}>{deleting ? "Deleting…" : "Confirm Delete"}</button></div></TimetableModal>}
  </main>;
}
