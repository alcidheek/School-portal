import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import type { AcademicSession, AdminUser, SchoolClass } from "../../services/adminService";
import { createTimetableLesson, updateTimetableLesson, getTimetableEligibility, type CreateTimetableLessonRequest, type TimetableEligibility, type TimetableEntryDetails, type TimetableWeekday } from "../../services/timetableService";
import useTimetableTerms from "./useTimetableTerms";

export function TimetableModal({ title, busy, close, children }: { title: string; busy: boolean; close: () => void; children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    container.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <div className="timetable-modal-overlay"><div ref={container} tabIndex={-1} className="timetable-modal" role="dialog" aria-modal="true" aria-labelledby="timetable-dialog-title" onKeyDown={event => {
    if (event.key === "Escape" && !busy) { event.stopPropagation(); close(); }
    if (event.key === "Tab") {
      const items = container.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex="0"]');
      if (!items?.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === container.current)) { event.preventDefault(); first.focus(); }
    }
  }}>
    <div className="timetable-modal-heading"><h2 id="timetable-dialog-title">{title}</h2><button type="button" onClick={close} disabled={busy} aria-label="Close dialog">×</button></div>
    {children}
  </div></div>;
}

type Props = {
  sessions: AcademicSession[]; classes: SchoolClass[]; users: AdminUser[];
  initial: CreateTimetableLessonRequest; lesson?: TimetableEntryDetails;
  close: () => void; saved: (context: CreateTimetableLessonRequest) => void;
};

export default function TimetableLessonDialog({ sessions, classes, users, initial, lesson, close, saved }: Props) {
  const [form, setForm] = useState(initial);
  const [termChoice, setTermChoice] = useState(initial.term_id);
  const [retry, setRetry] = useState(0);
  const { terms, defaultTermID, loading: termsLoading, error: termsError } = useTimetableTerms(form.academic_session_id, retry);
  const termID = terms.some(term => term.id === termChoice) ? termChoice : defaultTermID;
  const key = `${form.academic_session_id}:${termID}:${form.class_id}:${retry}`;
  const [eligibility, setEligibility] = useState<{ key: string; data?: TimetableEligibility; error: string }>({ key: "", error: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  useEffect(() => {
    if (!form.academic_session_id || !termID || !form.class_id) return;
    let current = true;
    getTimetableEligibility(form.class_id, form.academic_session_id, termID).then(data => {
      if (current) setEligibility({ key, data, error: "" });
    }).catch(error => {
      if (current) setEligibility({ key, error: error instanceof Error ? error.message : "Unable to load eligible assignments." });
    });
    return () => { current = false; };
  }, [form.academic_session_id, form.class_id, termID, key]);
  const configuration = eligibility.key === key ? eligibility.data : undefined;
  const assignments = configuration?.subject_teachers.filter(assignment => users.some(user => user.id === assignment.teacher.id && user.role === "TEACHER" && user.is_active)) ?? [];
  const subjects = configuration?.subjects.filter(subject => assignments.some(assignment => assignment.subject_id === subject.id)) ?? [];
  const subjectID = subjects.some(subject => subject.id === form.subject_id) ? form.subject_id : "";
  const teachers = assignments.filter(assignment => assignment.subject_id === subjectID).map(assignment => assignment.teacher);
  const teacherID = teachers.some(teacher => teacher.id === form.teacher_id) ? form.teacher_id : teachers[0]?.id ?? "";
  const ready = !!configuration && !termsLoading && !!termID && !!subjectID && !!teacherID;
  const loadError = termsError || (eligibility.key === key ? eligibility.error : "");
  function change(field: keyof CreateTimetableLessonRequest, value: string | number) {
    setError(""); setForm(previous => ({ ...previous, [field]: value }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    if (!ready || !form.start_time || !form.end_time) { setError("Select all required lesson fields."); return; }
    const start = form.start_time.length === 5 ? `${form.start_time}:00` : form.start_time;
    const end = form.end_time.length === 5 ? `${form.end_time}:00` : form.end_time;
    if (start >= end) { setError("End time must be after start time."); return; }
    const payload = { ...form, term_id: termID, subject_id: subjectID, teacher_id: teacherID, start_time: start, end_time: end };
    submitting.current = true; setSaving(true); setError("");
    try {
      if (lesson) await updateTimetableLesson(lesson.id, payload);
      else await createTimetableLesson(payload);
      saved(payload);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to save lesson."); }
    finally { submitting.current = false; setSaving(false); }
  }
  return <TimetableModal title={lesson ? "Edit Lesson" : "Add Lesson"} busy={saving} close={close}>
    <form onSubmit={event => void submit(event)}>
      <fieldset disabled={saving} className="timetable-form">
        <label>Academic Session<select required value={form.academic_session_id} onChange={event => { change("academic_session_id", event.target.value); setTermChoice(""); setForm(previous => ({ ...previous, subject_id: "", teacher_id: "" })); }}><option value="">Select session</option>{sessions.map(session => <option key={session.id} value={session.id}>{session.name}</option>)}</select></label>
        <label>Term<select required disabled={termsLoading || !terms.length} value={termID} onChange={event => { setTermChoice(event.target.value); setForm(previous => ({ ...previous, subject_id: "", teacher_id: "" })); }}><option value="">{termsLoading ? "Loading terms…" : "Select term"}</option>{terms.map(term => <option key={term.id} value={term.id}>{term.name.replaceAll("_", " ")}</option>)}</select></label>
        <label>Class<select required value={form.class_id} onChange={event => { change("class_id", event.target.value); setForm(previous => ({ ...previous, subject_id: "", teacher_id: "" })); }}><option value="">Select class</option>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Subject<select required disabled={!configuration} value={subjectID} onChange={event => { change("subject_id", event.target.value); setForm(previous => ({ ...previous, teacher_id: "" })); }}><option value="">Select subject</option>{subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></label>
        <label>Assigned Teacher<select required disabled={!subjectID} value={teacherID} onChange={event => change("teacher_id", event.target.value)}><option value="">Select teacher</option>{teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
        <label>Day of Week<select required value={form.day_of_week} onChange={event => change("day_of_week", Number(event.target.value) as TimetableWeekday)}>{["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day, index) => <option key={day} value={index + 1}>{day}</option>)}</select></label>
        <label>Start Time<input type="time" step="1" required value={form.start_time} onChange={event => change("start_time", event.target.value)} /></label>
        <label>End Time<input type="time" step="1" required value={form.end_time} onChange={event => change("end_time", event.target.value)} /></label>
      </fieldset>
      {termsLoading || (!configuration && !loadError && termID && form.class_id) ? <p role="status">Loading lesson options…</p> : null}
      {!termsLoading && !terms.length && !loadError && <p>No terms exist for this session.</p>}
      {configuration && subjects.length === 0 && <p>No offered subjects with active assigned teachers. Configure class subjects and teacher assignments first.</p>}
      {loadError && <p role="alert">{loadError} <button type="button" disabled={saving} onClick={() => setRetry(value => value + 1)}>Retry options</button></p>}
      {error && <p className="timetable-error" role="alert">{error}</p>}
      <div className="timetable-modal-actions"><button type="button" disabled={saving} onClick={close}>Cancel</button><button className="timetable-add-button" type="submit" disabled={saving || !ready}>{saving ? "Saving…" : "Save Lesson"}</button></div>
    </form>
  </TimetableModal>;
}
