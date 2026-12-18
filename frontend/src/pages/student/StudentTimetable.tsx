import { useEffect, useState } from "react";
import { CalendarDays, GraduationCap } from "lucide-react";
import {
  getStudentCurrentClass,
  getStudentPeriod,
  type StudentCurrentClass,
  type StudentPeriod,
} from "../../services/studentDashboardService";
import {
  getStudentWeeklyTimetable,
  type TimetableEntryDetails,
} from "../../services/timetableService";
import {
  SCHOOL_DAYS, conflictingLessonIds, orderedLessons,
  subjectColor, timeSeconds, timetableSlots,
} from "../teacher/teacherTimetableUtils";
import { attendanceTermLabel } from "./studentAttendanceUtils";
import "./StudentTimetable.css";

type Schedule = {
  period: StudentPeriod;
  enrollment: StudentCurrentClass;
  lessons: TimetableEntryDetails[];
};

function timeLabel(seconds: number) {
  const hour = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = seconds % 60;
  return `${hour % 12 || 12}:${String(minutes).padStart(2, "0")}${
    remainder ? `:${String(remainder).padStart(2, "0")}` : ""
  } ${hour < 12 ? "AM" : "PM"}`;
}

function WeeklyGrid({ lessons }: { lessons: TimetableEntryDetails[] }) {
  const slots = timetableSlots(lessons);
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
    <div className="student-timetable__scroll" tabIndex={0}
      role="region" aria-label="Scrollable weekly timetable">
      <table aria-label="My weekly timetable">
        <thead><tr>
          <th scope="col">Time</th>
          {days.map((day) => (
            <th scope="col" key={day.id}>{day.name}</th>
          ))}
        </tr></thead>
        <tbody>
          {slots.map((slot) => (
            <tr key={slot.start}>
              <th scope="row">
                {timeLabel(slot.start)} – {timeLabel(slot.end)}
              </th>
              {days.map((day) => {
                const group = day.groups.find(
                  (item) => item.start <= slot.start && item.end > slot.start,
                );
                if (!group) return (
                  <td key={day.id}>
                    <span className="student-timetable__empty"
                      aria-label="No lesson scheduled">—</span>
                  </td>
                );
                if (group.start !== slot.start) return null;
                return (
                  <td key={day.id} rowSpan={slots.filter(
                    (item) => item.start >= group.start && item.end <= group.end,
                  ).length}>
                    {group.lessons.map((lesson) => (
                      <div key={lesson.id}
                        className={`student-timetable__lesson student-timetable__lesson--${
                          subjectColor(lesson.subject_id)
                        }`}>
                        <strong>{lesson.subject_name}</strong>
                      </div>
                    ))}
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

export default function StudentTimetable() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const period = await getStudentPeriod(controller.signal);
        if (controller.signal.aborted) return;
        if (!period) {
          setNotice("No active academic period is configured.");
          return;
        }

        const enrollment = await getStudentCurrentClass(controller.signal);
        if (controller.signal.aborted) return;
        if (!enrollment) {
          setNotice("You do not have an enrollment in the active academic term.");
          return;
        }
        if (enrollment.term_id !== period.term_id ||
            enrollment.academic_session.id !== period.academic_session_id) {
          throw new Error("Your academic period changed. Please try again.");
        }

        const records = await getStudentWeeklyTimetable();
        if (controller.signal.aborted) return;
        if (records.some((lesson) =>
          lesson.class_id !== enrollment.class.id ||
          lesson.term_id !== period.term_id ||
          lesson.academic_session_id !== period.academic_session_id
        )) {
          throw new Error("The timetable does not match your current enrollment.");
        }

        const unique = new Map<string, TimetableEntryDetails>();
        for (const lesson of records) {
          if (!lesson.id || !lesson.subject_id || !lesson.subject_name?.trim() ||
              !SCHOOL_DAYS.some((day) => day.id === lesson.day_of_week)) {
            throw new Error("The timetable contains an invalid lesson.");
          }
          const previous = unique.get(lesson.id);
          if (previous && (
            previous.subject_id !== lesson.subject_id ||
            previous.subject_name !== lesson.subject_name ||
            previous.day_of_week !== lesson.day_of_week ||
            previous.start_time !== lesson.start_time ||
            previous.end_time !== lesson.end_time
          )) {
            throw new Error("The timetable contains inconsistent duplicate lessons.");
          }
          unique.set(lesson.id, lesson);
        }
        const lessons = orderedLessons([...unique.values()]);
        timetableSlots(lessons);
        setSchedule({ period, enrollment, lessons });
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error
            ? cause.message : "Unable to load your timetable.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt]);

  const lessons = schedule?.lessons ?? [];
  const conflicts = conflictingLessonIds(lessons);

  function retry() {
    setSchedule(null);
    setError("");
    setNotice("");
    setLoading(true);
    setAttempt((value) => value + 1);
  }

  return (
    <main className="student-timetable" aria-busy={loading}>
      <section className="student-timetable__banner">
        <div>
          <h1>My Timetable</h1>
          <p>View your weekly class schedule at a glance.</p>
        </div>
        <div className="student-timetable__art" aria-hidden="true">
          <GraduationCap /><CalendarDays />
        </div>
      </section>

      {loading ? (
        <p className="student-timetable__state" role="status">
          Loading your timetable…
        </p>
      ) : error ? (
        <div className="student-timetable__state student-timetable__error"
          role="alert">
          <p>{error}</p>
          <button type="button" onClick={retry}>Try again</button>
        </div>
      ) : notice ? (
        <p className="student-timetable__state" role="status">{notice}</p>
      ) : schedule ? (
        <>
          <section className="student-timetable__controls"
            aria-label="Class and academic term">
            <span><strong>Class:</strong> {schedule.enrollment.class.name}</span>
            <span><strong>Term:</strong> {attendanceTermLabel(
              schedule.period.term_name, schedule.period.academic_session_name,
            )}</span>
          </section>

          {conflicts.size > 0 && (
            <p className="student-timetable__warning" role="alert">
              Some lessons overlap. All subjects are shown.
              Please contact an Administrator to correct the timetable.
            </p>
          )}
          {lessons.length ? <WeeklyGrid lessons={lessons} /> : (
            <p className="student-timetable__state">
              No timetable has been configured for your class.
            </p>
          )}
        </>
      ) : null}
    </main>
  );
}
