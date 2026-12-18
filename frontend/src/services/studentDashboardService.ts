import { authenticatedFetch } from "./authSession";
import { readApiResponse } from "./apiResponse";
import type { Reference } from "./resultService";

export type StudentPeriod = {
  academic_session_id: string;
  academic_session_name: string;
  term_id: string;
  term_name: string;
  term_start_date: string;
  term_end_date: string;
};

export type StudentCurrentClass = {
  term_id: string;
  academic_session: Reference;
  class: Reference;
  class_teacher: (Reference & { phone: string | null }) | null;
};

export type StudentAnnouncement = {
  id: string;
  title: string;
  message: string;
  published_at: string;
  read_at?: string | null;
};

export type StudentLesson = {
  id: string;
  academic_session_id: string;
  term_id: string;
  class_id: string;
  subject_name: string;
  start_time: string;
  end_time: string;
};

export type StudentAttendanceRecord = {
  student_id: string;
  academic_session_id: string;
  term_id: string;
  class_id: string;
  date: string;
  status: "PRESENT" | "ABSENT";
};

export type StudentReportCard = {
  academic_session: Reference;
  term: Reference;
  student: { average_score: number };
  subjects: {
    subject: Reference;
    total_score: number;
    grade: string;
  }[];
};

async function studentRequest<T>(
  path: string,
  signal: AbortSignal,
  allowNotFound = false,
): Promise<T | null> {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");
  const response = await authenticatedFetch(`http://localhost:8080/api/v1/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (allowNotFound && response.status === 404) return null;
  return readApiResponse<T>(response, "Unable to load dashboard information.");
}

function periodQuery(period: StudentPeriod): string {
  return new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  }).toString();
}

export type StudentProfile = {
  user_id: string;
  full_name: string;
  role: "STUDENT";
  email: string;
  phone: string;
  is_active: boolean;
  admission_number?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  date_of_birth?: string | null;
  gender?: "MALE" | "FEMALE" | "OTHER" | null;
  home_address?: string | null;
  guardian_relationship?: "FATHER" | "MOTHER" | "GUARDIAN" | "OTHER" | null;
  guardian_email?: string | null;
};

export function getStudentProfile(signal: AbortSignal) {
  return studentRequest<StudentProfile>("me", signal);
}

export function getStudentPeriod(signal: AbortSignal) {
  return studentRequest<StudentPeriod>("student/academic-period", signal, true);
}

export function getStudentCurrentClass(signal: AbortSignal) {
  return studentRequest<StudentCurrentClass>("student/current-class", signal, true);
}

export function getStudentAttendance(period: StudentPeriod, signal: AbortSignal) {
  return studentRequest<{ attendance: StudentAttendanceRecord[] }>(
    `student/attendance?${periodQuery(period)}`, signal,
  );
}

export function getStudentReportCard(period: StudentPeriod, signal: AbortSignal) {
  return studentRequest<{ report_card: StudentReportCard }>(
    `student/report-card?${periodQuery(period)}`, signal, true,
  );
}

export function getStudentTimetable(signal: AbortSignal) {
  return studentRequest<{ timetable: StudentLesson[] }>("student/timetable/today", signal);
}

export function getStudentAnnouncements(signal: AbortSignal) {
  return studentRequest<{ announcements: StudentAnnouncement[] }>("student/announcements", signal);
}
