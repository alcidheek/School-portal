import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type CSSProperties,
} from "react";
import {
  BookOpen, CalendarDays, Grid3X3, Info, Layers, List, RefreshCw,
} from "lucide-react";
import {
  getTeacherActivePeriod,
  type TeacherAcademicPeriod,
} from "../../services/teacherAnnouncementService";
import {
  getTeacherTimetable,
  type TimetableEntryDetails,
} from "../../services/timetableService";
import {
  SCHOOL_DAYS, conflictingLessonIds, lagosToday, orderedLessons,
  teachingLoad, timeLabel, timeSeconds, timetableSlots,
} from "./teacherTimetableUtils";
import "./TeacherTimetable.css";

type Schedule = {
  period: TeacherAcademicPeriod;
  lessons: TimetableEntryDetails[];
};

const SubjectColors = createContext<Map<string, CSSProperties>>(new Map());

function lessonTime(lesson: TimetableEntryDetails) {
  return `${timeLabel(timeSeconds(lesson.start_time))} – ${
    timeLabel(timeSeconds(lesson.end_time))
  }`;
}

function Lesson({ lesson }: { lesson: TimetableEntryDetails }) {
  const colors = useContext(SubjectColors);
  return (
    <div
      className="teacher-timetable__lesson"
      style={colors.get(lesson.subject_id)}
    >
      <BookOpen size={16} aria-hidden="true" />
      <div>
        <strong>{lesson.subject_name}</strong>
        <small>{lesson.class_name}</small>
        <small>{lessonTime(lesson)}</small>
      </div>
    </div>
  );
}

function WeeklyGrid({ lessons }: { lessons: TimetableEntryDetails[] }) {
  const slots = timetableSlots(lessons);
  // Merge overlapping intervals into a shared cell, retaining every lesson.
  const days = SCHOOL_DAYS.map((day) => {
    const groups: {
      start: number;
      end: number;
      lessons: TimetableEntryDetails[];
    }[] = [];
    for (const lesson of lessons.filter((item) => item.day_of_week === day.id)) {
      const start = timeSeconds(lesson.start_time);
      const end = timeSeconds(lesson.end_time);
      const last = groups[groups.length - 1];
      if (last && start < last.end) {
        last.end = Math.max(last.end, end);
        last.lessons.push(lesson);
      } else {
        groups.push({ start, end, lessons: [lesson] });
      }
    }
    return { ...day, groups };
  });

  return (
    <div className="teacher-timetable__scroll">
      <table className="teacher-timetable__grid" aria-label="Weekly teaching timetable">
        <thead>
          <tr>
            <th scope="col">Time</th>
            {days.map((day) => <th scope="col" key={day.id}>{day.short}</th>)}
          </tr>
        </thead>
        <tbody>
          {slots.map((slot) => (
            <tr key={slot.start}>
              <th scope="row">
                {timeLabel(slot.start)} – {timeLabel(slot.end)}
                <small>{Number(((slot.end - slot.start) / 60).toFixed(2))} min</small>
              </th>
              {days.map((day) => {
                const group = day.groups.find(
                  (item) => item.start <= slot.start && item.end > slot.start,
                );
                if (!group) {
                  return (
                    <td key={day.id}>
                      <span className="teacher-timetable__empty-cell">—</span>
                    </td>
                  );
                }
                if (group.start !== slot.start) return null;
                const span = slots.filter(
                  (item) => item.start >= group.start && item.end <= group.end,
                ).length;
                return (
                  <td key={day.id} rowSpan={span}>
                    {group.lessons.map((lesson) => <Lesson key={lesson.id} lesson={lesson} />)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function TeacherTimetable() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<"weekly" | "list">("weekly");
  const [now, setNow] = useState(() => new Date());
  const generation = useRef(0);

  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError("");
    setSchedule(null);
    try {
      const period = await getTeacherActivePeriod();
      if (!period?.academic_session_id || !period.term_id) {
        throw new Error("No active academic session or term is available.");
      }
      const lessons = orderedLessons(await getTeacherTimetable(period));
      timetableSlots(lessons);
      if (lessons.some((lesson) =>
        !SCHOOL_DAYS.some((day) => day.id === lesson.day_of_week)
      )) {
        throw new Error("The timetable contains an unsupported weekday.");
      }
      if (request === generation.current) {
        setSchedule({ period, lessons });
        setNow(new Date());
      }
    } catch (cause) {
      if (request === generation.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load your timetable.");
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load]);

  // Update the displayed date locally; this does not poll the backend.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const lessons = schedule?.lessons ?? [];
  const subjectIds = [...new Set(lessons.map((lesson) => lesson.subject_id))].sort();
  const subjectColors = new Map<string, CSSProperties>(
    subjectIds.map((id, index) => {
      const hue = (210 + index * 360 / subjectIds.length) % 360;
      return [id, {
        "--lesson-bg": `hsl(${hue} 60% 21%)`,
        "--lesson-border": `hsl(${hue} 75% 55%)`,
      } as CSSProperties];
    }),
  );
  const today = lagosToday(now);
  const todayLessons = lessons.filter((lesson) => lesson.day_of_week === today.weekday);
  const loadRows = teachingLoad(lessons);
  const conflicts = conflictingLessonIds(lessons);
  const subjects = [...new Map(
    lessons.map((lesson) => [lesson.subject_id, lesson.subject_name]),
  ).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const termName = schedule?.period.term_name.replaceAll("_", " ").toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

  return (
    <SubjectColors.Provider value={subjectColors}>
    <main className="teacher-timetable">
      <header className="teacher-timetable__heading">
        <CalendarDays size={30} aria-hidden="true" />
        <div>
          <h1>Timetable</h1>
          <p>View your weekly teaching timetable for the active term.</p>
        </div>
      </header>

      {error && (
        <div className="teacher-timetable__error" role="alert">
          <p>{error}</p>
          <button className="teacher-timetable__retry" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      <div className="teacher-timetable__layout">
        <div className="teacher-timetable__main">
          <div className="teacher-timetable__period" aria-label="Active academic period">
            <Info size={16} aria-hidden="true" />
            {schedule ? (
              <>
                <span>Academic Session: {schedule.period.academic_session_name}</span>
                <span>Term: {termName}</span>
              </>
            ) : <span>{loading ? "Loading active academic period…" : "Academic period unavailable."}</span>}
          </div>

          <section className="teacher-timetable__panel" aria-labelledby="teacher-week-title">
            <header className="teacher-timetable__panel-header">
              <h2 id="teacher-week-title"><CalendarDays size={20} /> My Weekly Timetable</h2>
              <div className="teacher-timetable__actions">
                <button onClick={() => void load()} disabled={loading}>
                  <RefreshCw size={14} /> {loading ? "Refreshing…" : "Refresh"}
                </button>
                <button aria-pressed={view === "weekly"} onClick={() => setView("weekly")}>
                  <Grid3X3 size={14} /> Weekly View
                </button>
                <button aria-pressed={view === "list"} onClick={() => setView("list")}>
                  <List size={14} /> List View
                </button>
              </div>
            </header>

            {loading ? (
              <p className="teacher-timetable__message" role="status">Loading your teaching timetable…</p>
            ) : !schedule ? (
              <p className="teacher-timetable__message">Your timetable could not be loaded.</p>
            ) : lessons.length === 0 ? (
              <p className="teacher-timetable__message">
                No lessons are scheduled for you in the active term.
                Contact an Administrator if you expected assigned lessons.
              </p>
            ) : (
              <>
                {conflicts.size > 0 && (
                  <p className="teacher-timetable__warning" role="status">
                    Some lessons overlap. All lessons are shown with their actual times.
                    Please contact an Administrator to resolve the conflict.
                  </p>
                )}
                {view === "weekly" ? <WeeklyGrid lessons={lessons} /> : (
                  <div>
                    {SCHOOL_DAYS.map((day) => {
                      const entries = lessons.filter((lesson) => lesson.day_of_week === day.id);
                      return (
                        <section className="teacher-timetable__list-day" key={day.id}>
                          <h3>{day.name}</h3>
                          {entries.length ? (
                            <ul>
                              {entries.map((lesson) => (
                                <li key={lesson.id}><Lesson lesson={lesson} /></li>
                              ))}
                            </ul>
                          ) : <p className="teacher-timetable__message">No lessons scheduled.</p>}
                        </section>
                      );
                    })}
                  </div>
                )}
                <div className="teacher-timetable__legend" aria-label="Subject colors">
                  {subjects.map(([id, name]) => (
                    <span key={id} style={subjectColors.get(id)}>
                      <i aria-hidden="true" />{name}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>

        <aside className="teacher-timetable__aside">
          <section className="teacher-timetable__panel" aria-labelledby="teacher-today-title">
            <h2 id="teacher-today-title"><CalendarDays size={20} /> Today's Schedule</h2>
            <p className="teacher-timetable__date">{today.label}</p>
            {!schedule ? (
              <p className="teacher-timetable__message">{loading ? "Loading…" : "Schedule unavailable."}</p>
            ) : todayLessons.length ? (
              <ul className="teacher-timetable__today">
                {todayLessons.map((lesson) => (
                  <li key={lesson.id}>
                    <Lesson lesson={lesson} />
                  </li>
                ))}
              </ul>
            ) : <p className="teacher-timetable__message">No lessons scheduled for today.</p>}
          </section>

          <section className="teacher-timetable__panel" aria-labelledby="teacher-load-title">
            <h2 id="teacher-load-title"><Layers size={20} /> My Teaching Load</h2>
            <p className="teacher-timetable__date">This term</p>
            {!schedule ? (
              <p className="teacher-timetable__message">{loading ? "Loading…" : "Teaching load unavailable."}</p>
            ) : (
              <div className="teacher-timetable__scroll">
                <table className="teacher-timetable__load" aria-label="Weekly teaching load">
                  <thead><tr><th scope="col">Subject</th><th scope="col">Class</th><th scope="col">Lessons/Week</th></tr></thead>
                  <tbody>
                    {loadRows.map((row) => (
                      <tr key={`${row.subjectId}:${row.classId}`}>
                        <th scope="row">{row.subjectName}</th>
                        <td>{row.className}</td><td>{row.count}</td>
                      </tr>
                    ))}
                    {!loadRows.length && <tr><td colSpan={3}>No scheduled lessons.</td></tr>}
                  </tbody>
                  <tfoot><tr><th scope="row" colSpan={2}>Total</th><td>{lessons.length}</td></tr></tfoot>
                </table>
              </div>
            )}
          </section>
        </aside>
      </div>
    </main>
    </SubjectColors.Provider>
  );
}
