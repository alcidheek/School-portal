
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  Clock3,
  FileText,
  GraduationCap,
  UsersRound,
} from "lucide-react";

import { resultRequest } from "../../services/resultService";
import { getTeacherActivePeriod } from "../../services/teacherAnnouncementService";
import { getTeacherStudentClasses } from "../../services/teacherStudentService";
import { getTeacherSubjects } from "../../services/teacherSubjectService";
import { getTeacherAttendanceHistory } from "../../services/attendanceService";
import { attendanceForDate, lagosToday } from "./teacherDashboardUtils";
import "./TeacherDashboard.css";

type DashboardCounts = {
  students: number;
  classes: number;
  subjects: number;
};

type DashboardAttendance = {
  present: number;
  absent: number;
  percentage: number | null;
};

type Lesson = {
  id: string;
  class_name: string;
  subject_name: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  status?: "UPCOMING" | "ONGOING" | "COMPLETED";
};

type TeacherTimetableResponse = {
  timetable: Lesson[];
};

function formatLessonTime(value: string) {
  const [hours = "0", minutes = "0"] = value.split(":");

  const hour = Number(hours);
  const minute = Number(minutes);

  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return value;
  }

  const period = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;

  return `${displayHour}:${String(minute).padStart(2, "0")} ${period}`;
}

function formatDate() {
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
}

function TeacherDashboard() {
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(true);
  const [lessonError, setLessonError] = useState("");
  const [counts, setCounts] = useState<DashboardCounts | null>(null);
  const [countsError, setCountsError] = useState("");
  const [attendance, setAttendance] = useState<DashboardAttendance | null>(null);
  const [attendanceError, setAttendanceError] = useState("");
  const [attendanceUnavailable, setAttendanceUnavailable] = useState(false);
  const [loadingStats, setLoadingStats] = useState(true);
  const [animationProgress, setAnimationProgress] = useState(0);
  const [overviewVisible, setOverviewVisible] = useState(false);
  const overviewRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = overviewRef.current;
    if (!element) return;
    if (!("IntersectionObserver" in window)) {
      const frame = requestAnimationFrame(() => setOverviewVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setOverviewVisible(true);
        observer.disconnect();
      }
    }, { threshold: 0.2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;

    async function loadDashboard() {
      try {
        const period = await getTeacherActivePeriod();
        const classes = await getTeacherStudentClasses(period);
        if (classes.academic_session_id !== period.academic_session_id ||
            classes.term_id !== period.term_id ||
            !Array.isArray(classes.classes) ||
            classes.classes.some((item) =>
              !Number.isInteger(item.student_count) || item.student_count < 0)) {
          throw new Error("Class assignments could not be read. Refresh the dashboard.");
        }
        const classTeacherClasses = classes.classes.filter(
          (item) => item.assignment_role === "CLASS_TEACHER",
        );
        const [subjectsResult, attendanceResult] = await Promise.allSettled([
          getTeacherSubjects(period, classes),
          Promise.all(classTeacherClasses.map((item) =>
            getTeacherAttendanceHistory(item.id, period))),
        ]);
        if (!active) return;

        if (subjectsResult.status === "fulfilled") {
          setCounts({
            students: classes.classes.reduce((total, item) => total + item.student_count, 0),
            classes: classes.classes.length,
            subjects: subjectsResult.value.subject_count,
          });
        } else {
          setCountsError(subjectsResult.reason instanceof Error
            ? subjectsResult.reason.message : "Unable to load assignment statistics.");
        }

        if (!classTeacherClasses.length) {
          setAttendanceUnavailable(true);
        } else if (attendanceResult.status === "fulfilled") {
          try {
            setAttendance(attendanceForDate(attendanceResult.value, lagosToday()));
          } catch (cause) {
            setAttendanceError(cause instanceof Error
              ? cause.message : "Unable to read attendance statistics.");
          }
        } else {
          setAttendanceError(attendanceResult.reason instanceof Error
            ? attendanceResult.reason.message : "Unable to load attendance statistics.");
        }
      } catch (cause) {
        if (!active) return;
        const message = cause instanceof Error
          ? cause.message : "Unable to load dashboard statistics.";
        setCountsError(message);
        setAttendanceError(message);
      } finally {
        if (active) setLoadingStats(false);
      }
    }

    void loadDashboard();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const percentage = attendance?.percentage;
    if (percentage == null || !overviewVisible) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const frame = requestAnimationFrame(() => setAnimationProgress(1));
      return () => cancelAnimationFrame(frame);
    }
    let frame = 0;
    let start: number | undefined;
    const animate = (time: number) => {
      start ??= time;
      const progress = Math.min((time - start) / 900, 1);
      setAnimationProgress(1 - (1 - progress) ** 3);
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [attendance, overviewVisible]);

  const animatedPercentage = Math.round(
    (attendance?.percentage ?? 0) * animationProgress,
  );

  useEffect(() => {
    let active = true;

    async function loadLessons() {
      try {
        const response =
          await resultRequest<TeacherTimetableResponse>(
            "teacher/timetable/today"
          );

        if (!active) return;

        const sorted = [...(response.timetable ?? [])].sort(
          (a, b) => a.start_time.localeCompare(b.start_time)
        );

        setLessons(sorted);
        setLessonError("");
      } catch (error) {
        if (!active) return;

        setLessonError(
          error instanceof Error
            ? error.message
            : "Unable to retrieve today's lessons."
        );
      } finally {
        if (active) setLoadingLessons(false);
      }
    }

    void loadLessons();

    return () => {
      active = false;
    };
  }, []);

  const stats = [
    {
      label: "My Students",
      value: loadingStats ? "…" : counts?.students ?? "—",
      description: "Students in assigned classes",
      icon: GraduationCap,
      color: "blue",
    },
    {
      label: "My Subjects",
      value: loadingStats ? "…" : counts?.subjects ?? "—",
      description: "Assigned teaching subjects",
      icon: BookOpen,
      color: "green",
    },
    {
      label: "My Classes",
      value: loadingStats ? "…" : counts?.classes ?? "—",
      description: "Classes assigned to you",
      icon: UsersRound,
      color: "purple",
    },
    {
      label: "Attendance Today",
      value: loadingStats ? "…" : attendance?.percentage == null
        ? "—" : `${attendance.percentage}%`,
      description: "Present among recorded students",
      icon: CalendarCheck,
      color: "teal",
    },
  ];

  return (
    <main className="teacher-dashboard">
      {/* WELCOME BANNER */}
      <section className="teacher-dashboard-welcome">
        <div className="teacher-dashboard-welcome-content">
          <span className="teacher-dashboard-eyebrow">
            TEACHER PORTAL
          </span>

          <h1>Welcome to BluePrint!</h1>

          <p>
            Manage your classes, track student progress, and
            stay organized throughout the academic term.
          </p>

          <div className="teacher-dashboard-date">
            <CalendarDays size={17} />
            <span>{formatDate()}</span>
          </div>
        </div>

        <div
          className="teacher-dashboard-welcome-art"
          aria-hidden="true"
        >
          <BookOpen size={110} strokeWidth={1.1} />
        </div>
      </section>

      {/* SUMMARY CARDS */}
      <section
        className="teacher-dashboard-stats"
        aria-label="Teacher overview"
      >
        {stats.map((stat) => {
          const Icon = stat.icon;

          return (
            <article
              className="teacher-dashboard-stat-card"
              key={stat.label}
            >
              <div
                className={`teacher-dashboard-stat-icon ${stat.color}`}
              >
                <Icon size={28} aria-hidden="true" />
              </div>

              <div className="teacher-dashboard-stat-info">
                <span>{stat.label}</span>
                <strong>{stat.value}</strong>
                <small>{stat.description}</small>
              </div>
            </article>
          );
        })}
      </section>

      {countsError && (
        <p className="teacher-dashboard-error" role="alert">{countsError}</p>
      )}

      {/* MAIN DASHBOARD GRID */}
      <div className="teacher-dashboard-grid">
        {/* TODAY'S CLASSES */}
        <section className="teacher-dashboard-panel">
          <div className="teacher-dashboard-panel-heading">
            <div className="teacher-dashboard-section-title">
              <div className="teacher-dashboard-heading-icon">
                <CalendarDays size={21} />
              </div>

              <div>
                <h2>Today's Classes</h2>
                <p>Your teaching schedule for today</p>
              </div>
            </div>

            <span className="teacher-dashboard-count">
              {loadingLessons ? "..." : lessons.length} lessons
            </span>
          </div>

          <div className="teacher-dashboard-panel-body">
            {loadingLessons ? (
              <div className="teacher-dashboard-empty" role="status">
                <Clock3 size={30} />
                <p>Loading today's classes...</p>
              </div>
            ) : lessonError ? (
              <div className="teacher-dashboard-error" role="alert">
                {lessonError}
              </div>
            ) : lessons.length === 0 ? (
              <div className="teacher-dashboard-empty">
                <CalendarDays size={34} />
                <h3>No classes scheduled today</h3>
                <p>
                  Your timetable has no lessons for today.
                </p>
              </div>
            ) : (
              <div className="teacher-dashboard-lessons">
                {lessons.map((lesson) => (
                  <article
                    className="teacher-dashboard-lesson"
                    key={lesson.id}
                  >
                    <div className="teacher-dashboard-lesson-time">
                      <Clock3 size={16} />
                      <span>
                        {formatLessonTime(lesson.start_time)}
                        {" – "}
                        {formatLessonTime(lesson.end_time)}
                      </span>
                    </div>

                    <div className="teacher-dashboard-lesson-info">
                      <h3>{lesson.subject_name}</h3>
                      <p>{lesson.class_name}</p>
                    </div>

                    {lesson.status && (
                      <span
                        className={`teacher-dashboard-lesson-status ${lesson.status.toLowerCase()}`}
                      >
                        {lesson.status.toLowerCase()}
                      </span>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="teacher-dashboard-panel-footer">
            <span>
              Your lessons are managed by the school administrator.
            </span>
          </div>
        </section>

        {/* QUICK ACTIONS */}
        <section className="teacher-dashboard-panel">
          <div className="teacher-dashboard-panel-heading">
            <div className="teacher-dashboard-section-title">
              <div className="teacher-dashboard-heading-icon">
                <ClipboardCheck size={21} />
              </div>

              <div>
                <h2>Teacher Quick Actions</h2>
                <p>Frequently used teaching tools</p>
              </div>
            </div>
          </div>

          <div className="teacher-dashboard-quick-actions">
            <Link
              to="/teacher/attendance"
              className="teacher-dashboard-action"
            >
              <div className="teacher-dashboard-action-icon green">
                <CalendarCheck size={22} />
              </div>
              <div>
                <strong>Take Attendance</strong>
                <span>Record student attendance</span>
              </div>
              <ArrowRight size={18} />
            </Link>

            <Link
              to="/teacher/results"
              className="teacher-dashboard-action"
            >
              <div className="teacher-dashboard-action-icon blue">
                <FileText size={22} />
              </div>
              <div>
                <strong>Manage Results</strong>
                <span>Enter and submit student scores</span>
              </div>
              <ArrowRight size={18} />
            </Link>

            <Link
              to="/teacher/classes"
              className="teacher-dashboard-action"
            >
              <div className="teacher-dashboard-action-icon purple">
                <UsersRound size={22} />
              </div>
              <div>
                <strong>My Classes</strong>
                <span>View assigned classes</span>
              </div>
              <ArrowRight size={18} />
            </Link>

            <Link
              to="/teacher/students"
              className="teacher-dashboard-action"
            >
              <div className="teacher-dashboard-action-icon orange">
                <GraduationCap size={22} />
              </div>
              <div>
                <strong>My Students</strong>
                <span>View students in your classes</span>
              </div>
              <ArrowRight size={18} />
            </Link>
          </div>
        </section>

        {/* ATTENDANCE OVERVIEW */}
        <section className="teacher-dashboard-panel" ref={overviewRef}>
          <div className="teacher-dashboard-attendance-header">
            <h2>Attendance Overview</h2>
            <span className="teacher-dashboard-attendance-today">Today</span>
          </div>

          <div className="teacher-dashboard-attendance-overview">
            <div
              className="teacher-dashboard-attendance-ring"
              style={{
                background: attendance?.percentage == null
                  ? "#18446b"
                  : `conic-gradient(#19d3a7 0% ${animatedPercentage}%, #f4b740 ${animatedPercentage}% 100%)`,
              }}
              aria-label={attendance?.percentage == null
                ? "Attendance unavailable"
                : `${attendance.percentage}% present today`}
            >
              <div className="teacher-dashboard-attendance-ring-inner">
                <strong>
                  {attendance?.percentage == null ? "—" : `${animatedPercentage}%`}
                </strong>
                <span>Present Today</span>
              </div>
            </div>

            <div className="teacher-dashboard-attendance-details">
              <div className="teacher-dashboard-attendance-row">
                <span className="teacher-dashboard-attendance-dot teacher-dashboard-attendance-dot--present" />
                <span>Present</span>
                <strong>{attendance ? Math.round(attendance.present * animationProgress) : "—"}</strong>
                <span>
                  {attendance?.percentage == null ? "—" : `${animatedPercentage}%`}
                </span>
              </div>
              <div className="teacher-dashboard-attendance-row">
                <span className="teacher-dashboard-attendance-dot teacher-dashboard-attendance-dot--absent" />
                <span>Absent</span>
                <strong>{attendance ? Math.round(attendance.absent * animationProgress) : "—"}</strong>
                <span>
                  {attendance?.percentage == null
                    ? "—" : `${Math.round((100 - attendance.percentage) * animationProgress)}%`}
                </span>
              </div>
            </div>
          </div>

          {(loadingStats || attendanceError || attendanceUnavailable ||
            attendance?.percentage == null) && (
            <p className="teacher-dashboard-attendance-status"
              role={attendanceError ? "alert" : "status"}>
              {loadingStats ? "Loading attendance…" :
                attendanceError ? attendanceError :
                attendanceUnavailable ? "Attendance is available for assigned Class Teacher classes." :
                "No attendance recorded today."}
            </p>
          )}
        </section>

        {/* RECENT ACTIVITIES */}
        <section className="teacher-dashboard-panel">
          <div className="teacher-dashboard-panel-heading">
            <div className="teacher-dashboard-section-title">
              <div className="teacher-dashboard-heading-icon">
                <Bell size={21} />
              </div>

              <div>
                <h2>Recent Activities</h2>
                <p>Updates from your teaching activities</p>
              </div>
            </div>
          </div>

          <div className="teacher-dashboard-empty teacher-dashboard-activities-empty">
            <Clock3 size={32} />
            <h3>No activities to display</h3>
            <p>
              Recent teaching activities will appear here
              when activity data is integrated.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

export default TeacherDashboard;
