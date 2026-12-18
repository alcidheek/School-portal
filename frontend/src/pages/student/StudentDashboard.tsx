import { useEffect, useState } from "react";
import { BlobProvider } from "@react-pdf/renderer";
import { Link, useOutletContext } from "react-router-dom";
import { useScrollReveal } from "../../hooks/useScrollReveal";
import {
  Award, BookOpen, CalendarDays, ClipboardList, GraduationCap,
  Megaphone, UsersRound,
} from "lucide-react";
import type { StudentLayoutContext } from "../../components/student/StudentLayout";
import ReportCardPdf, { type PublishedClassReportCardData, type ResultSignatureImages, type SchoolBranding } from "../../components/results/ReportCardPdf";
import { getSchoolBranding, getSchoolLogoObjectUrl } from "../../services/classResultReviewService";
import { getPublishedResultSignatureDataUrl } from "../../services/resultSignatureService";
import {
  getStudentAnnouncements,
  getStudentAttendance,
  getStudentCurrentClass,
  getStudentPeriod,
  getStudentReportCard,
  getStudentTimetable,
  type StudentAnnouncement,
  type StudentCurrentClass,
  type StudentLesson,
  type StudentReportCard,
} from "../../services/studentDashboardService";
import {
  formatLessonTime, studentGreeting, summarizeAttendance,
} from "./studentDashboardUtils";
import bannerImage from "../../assets/blueprint-school-banner.png";
import "./StudentDashboard.css";

type Attendance = ReturnType<typeof summarizeAttendance>;
type Section<T> = { value: T | null; error: string };

type DashboardData = {
  currentClass: StudentCurrentClass | null;
  attendance: Section<Attendance>;
  report: Section<StudentReportCard>;
  timetable: Section<StudentLesson[]>;
  announcements: Section<StudentAnnouncement[]>;
};

type ReportAssets = { school: SchoolBranding; logo: string | null; signatures: ResultSignatureImages };

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to load this section.";

export default function StudentDashboard() {
  const { name, studentId, profileError } = useOutletContext<StudentLayoutContext>();
  const [data, setData] = useState<DashboardData | null>(null);
  useScrollReveal(".student-dashboard", data !== null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [reportAssets, setReportAssets] = useState<ReportAssets | null>(null);
  const [reportAssetsError, setReportAssetsError] = useState("");

  useEffect(() => {
    if (!studentId) return;
    const controller = new AbortController();

    async function load() {
      try {
        const period = await getStudentPeriod(controller.signal);
        if (!period) throw new Error("No active academic period is configured.");
        const currentClass = await getStudentCurrentClass(controller.signal);
        if (currentClass && (
          currentClass.academic_session.id !== period.academic_session_id ||
          currentClass.term_id !== period.term_id
        )) {
          throw new Error("The active academic period changed. Refresh the dashboard.");
        }

        const [attendance, report, timetable, announcements] = await Promise.allSettled([
          getStudentAttendance(period, controller.signal),
          getStudentReportCard(period, controller.signal),
          getStudentTimetable(controller.signal),
          getStudentAnnouncements(controller.signal),
        ]);
        if (controller.signal.aborted) return;

        const next: DashboardData = {
          currentClass,
          attendance: { value: null, error: "" },
          report: { value: null, error: "" },
          timetable: { value: null, error: "" },
          announcements: { value: null, error: "" },
        };

        if (attendance.status === "fulfilled" && attendance.value) {
          try {
            if (!Array.isArray(attendance.value.attendance) ||
                attendance.value.attendance.some((item) =>
                  item.student_id !== studentId ||
                  item.academic_session_id !== period.academic_session_id ||
                  item.term_id !== period.term_id ||
                  !currentClass || item.class_id !== currentClass.class.id)) {
              throw new Error("Attendance does not match your current enrollment.");
            }
            next.attendance.value = summarizeAttendance(attendance.value.attendance);
          } catch (cause) {
            next.attendance.error = errorMessage(cause);
          }
        } else {
          next.attendance.error = attendance.status === "rejected"
            ? errorMessage(attendance.reason) : "Attendance is unavailable.";
        }

        if (report.status === "fulfilled") {
          const card = report.value?.report_card ?? null;
          if (card && (
            card.academic_session.id !== period.academic_session_id ||
            card.term.id !== period.term_id ||
            !Array.isArray(card.subjects)
          )) {
            next.report.error = "The published report does not match the active period.";
          } else {
            next.report.value = card;
          }
        } else {
          next.report.error = errorMessage(report.reason);
        }

        if (timetable.status === "fulfilled" && timetable.value) {
          const lessons = timetable.value.timetable;
          if (!Array.isArray(lessons) || lessons.some((item) =>
            !currentClass || item.class_id !== currentClass.class.id ||
            item.academic_session_id !== period.academic_session_id ||
            item.term_id !== period.term_id)) {
            next.timetable.error = "The timetable does not match your current enrollment.";
          } else {
            next.timetable.value = lessons;
          }
        } else {
          next.timetable.error = timetable.status === "rejected"
            ? errorMessage(timetable.reason) : "Timetable is unavailable.";
        }

        if (announcements.status === "fulfilled" && announcements.value &&
            Array.isArray(announcements.value.announcements)) {
          next.announcements.value = announcements.value.announcements;
        } else {
          next.announcements.error = announcements.status === "rejected"
            ? errorMessage(announcements.reason) : "Announcements are unavailable.";
        }

        setData(next);
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [studentId]);

  const publishedReport = data?.report.value as PublishedClassReportCardData | null | undefined;
  useEffect(() => {
    if (!publishedReport) return;
    const controller = new AbortController();
    let logo: string | null = null;
    const period = { academic_session_id: publishedReport.academic_session.id, term_id: publishedReport.term.id };
    async function loadAssets() {
      try {
        const [school, classTeacher, administrator] = await Promise.all([
          getSchoolBranding(),
          getPublishedResultSignatureDataUrl(period, "class-teacher", controller.signal),
          getPublishedResultSignatureDataUrl(period, "administrator", controller.signal),
        ]);
        logo = await getSchoolLogoObjectUrl(controller.signal);
        if (controller.signal.aborted) {
          if (logo) URL.revokeObjectURL(logo);
          return;
        }
        setReportAssets({ school, logo, signatures: { versionId: publishedReport!.version.id, classTeacher, administrator } });
      } catch (cause) {
        if (!controller.signal.aborted) setReportAssetsError(errorMessage(cause));
      }
    }
    void loadAssets();
    return () => { controller.abort(); if (logo) URL.revokeObjectURL(logo); };
  }, [publishedReport]);

  useEffect(() => {
    if (data?.attendance.value?.percentage == null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const frame = requestAnimationFrame(() => setProgress(1));
      return () => cancelAnimationFrame(frame);
    }
    let frame = 0;
    let start: number | undefined;
    const animate = (time: number) => {
      start ??= time;
      const value = Math.min((time - start) / 900, 1);
      setProgress(1 - (1 - value) ** 3);
      if (value < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [data]);

  const attendance = data?.attendance.value;
  const report = data?.report.value;
  const percentage = attendance?.percentage;
  const animatedPercentage = Math.round((percentage ?? 0) * progress);
  const firstName = name?.trim().split(/\s+/)[0];
  const cards = [
    { label: "My Class", value: data?.currentClass?.class.name ?? "Unavailable", icon: BookOpen },
    { label: "Class Teacher", value: data?.currentClass?.class_teacher?.name ?? "Not assigned", phone: data?.currentClass?.class_teacher ? data.currentClass.class_teacher.phone?.trim() || "Not available" : undefined, icon: UsersRound },
    { label: "Attendance", value: data?.attendance.error ? "Unavailable" : percentage == null ? "No attendance yet" : `${percentage}%`, icon: CalendarDays },
    { label: "Latest Result", value: data?.report.error ? "Unavailable" : report ? `${report.student.average_score}%` : "Not published", icon: Award },
  ];

  return (
    <main className="student-dashboard">
      <section className="student-dashboard__welcome" style={{ backgroundImage: `url(${bannerImage})` }}>
        <h1>{studentGreeting()}{firstName ? `, ${firstName}` : ""}!</h1>
        <p>Welcome to your BluePrint Student Portal.</p>
      </section>

      {(profileError || error) && <p className="student-dashboard__error" role="alert">{profileError || error}</p>}
      {(loading && !profileError) && <p role="status">Loading your dashboard…</p>}

      {data && (
        <>
          {!data.currentClass && <p role="status">You are not enrolled in the active term.</p>}
          <section className="student-dashboard__cards" aria-label="Student summary">
            {cards.map(({ label, value, phone, icon: Icon }, index) => (
              <article className={`student-dashboard__card student-dashboard__card--${index + 1}`} key={label}>
                <Icon size={28} aria-hidden="true" />
                <div><span>{label}</span><strong>{value}</strong>{phone && <span>{phone}</span>}</div>
              </article>
            ))}
          </section>

          <div className="student-dashboard__middle scroll-reveal">
            <section className="student-dashboard__panel">
              <h2><CalendarDays size={20} /> Today’s Timetable</h2>
              {data.timetable.error ? <p role="alert">{data.timetable.error}</p> :
                !data.timetable.value?.length ? <p>No lessons scheduled for today.</p> :
                <ul className="student-dashboard__list">
                  {data.timetable.value.map((lesson) => (
                    <li key={lesson.id}>
                      <strong>{lesson.subject_name}</strong>
                      <span>{formatLessonTime(lesson.start_time)} – {formatLessonTime(lesson.end_time)}</span>
                    </li>
                  ))}
                </ul>}
            </section>

            <section className="student-dashboard__panel">
              <h2><Megaphone size={20} /> Announcements</h2>
              {data.announcements.error ? <p role="alert">{data.announcements.error}</p> :
                !data.announcements.value?.length ? <p>No announcements available.</p> :
                <ul className="student-dashboard__list">
                  {data.announcements.value.slice(0, 3).map((item) => (
                    <li key={item.id}>
                      <div><strong>{item.title}</strong><small>{item.message}</small></div>
                      <time dateTime={item.published_at}>
                        {new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", month: "short", day: "numeric" }).format(new Date(item.published_at))}
                      </time>
                    </li>
                  ))}
                </ul>}
            </section>
          </div>

          <div className="student-dashboard__bottom scroll-reveal">
            <section className="student-dashboard__panel">
              <header><h2><ClipboardList size={20} /> Report Card</h2><Link to="/student/results">View report card →</Link></header>
              {data.report.error ? <p role="alert">{data.report.error}</p> : !report ?
                <p>Your report card has not been published yet.</p> :
                reportAssetsError ? <p role="alert">{reportAssetsError}</p> : !reportAssets || !publishedReport ?
                  <p role="status">Preparing your report card…</p> :
                  <BlobProvider document={<ReportCardPdf source="published" reportCard={publishedReport} school={reportAssets.school} logoSrc={reportAssets.logo} signatureImages={reportAssets.signatures} />}>
                    {({ url, loading: pdfLoading, error: pdfError }) => pdfError ? <p role="alert">Unable to prepare your report card.</p> : pdfLoading || !url ? <p role="status">Preparing your report card…</p> :
                      <div style={{ border: "1px solid #d3e1f2", borderRadius: 10, overflow: "hidden", maxWidth: 460, background: "#f3f7fc" }}>
                        <div style={{ height: 150, overflow: "hidden", background: "#fff", position: "relative" }}>
                          <iframe title="Report card preview" src={`${url}#toolbar=0&navpanes=0&scrollbar=0`} tabIndex={-1} style={{ width: "100%", height: 500, border: 0, pointerEvents: "none" }} />
                        </div>
                        <div style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                          <span aria-hidden="true" style={{ background: "#db4437", color: "white", borderRadius: 6, padding: "9px 7px", fontWeight: 700 }}>PDF</span>
                          <div><strong>Report card.pdf</strong><p style={{ margin: 0 }}>{publishedReport.academic_session.name} · {publishedReport.term.name.replaceAll("_", " ")} · PDF</p></div>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-around", padding: "12px 16px", borderTop: "1px solid #d3e1f2", background: "white" }}>
                          <a href={url} target="_blank" rel="noopener noreferrer">Open</a>
                          <a href={url} download="report-card.pdf">Download</a>
                        </div>
                      </div>}
                  </BlobProvider>}
            </section>

            <section className="student-dashboard__panel">
              <h2><GraduationCap size={20} /> Attendance (This Term)</h2>
              {data.attendance.error ? <p role="alert">{data.attendance.error}</p> :
                percentage == null ? <p>No attendance yet.</p> :
                <div className="student-dashboard__attendance">
                  <div className="student-dashboard__donut"
                    style={{ background: `conic-gradient(#12be39 ${animatedPercentage}%, #e2e9f1 0)` }}
                    aria-label={`${percentage}% present`}>
                    <div><strong>{animatedPercentage}%</strong><span>Present</span></div>
                  </div>
                  <div>
                    <p>Present: <strong>{attendance?.present} days</strong></p>
                    <p>Absent: <strong>{attendance?.absent} days</strong></p>
                    <p>Total: <strong>{attendance?.total} recorded days</strong></p>
                  </div>
                </div>}
            </section>
          </div>
        </>
      )}
    </main>
  );
}
