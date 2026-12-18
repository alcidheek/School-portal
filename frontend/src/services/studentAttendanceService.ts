import { authenticatedFetch } from "./authSession";
import { readApiResponse } from "./apiResponse";
import type { AttendanceRecord } from "./attendanceService";
import type { Options } from "./resultService";
import type { StudentPeriod } from "./studentDashboardService";

export type StudentAttendancePeriod = Pick<
  StudentPeriod,
  "academic_session_id" | "term_id"
>;

export type StudentAttendanceOptions = Pick<
  Options,
  "sessions" | "terms"
>;

export type StudentAttendancePage = {
  attendance: AttendanceRecord[];
  summary: {
    present_days: number;
    absent_days: number;
    attendance_rate: number | null;
  };
  page: number;
  page_size: number;
  total: number;
};

async function attendanceRequest<T>(
  path: string,
  signal: AbortSignal,
): Promise<T> {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");

  const response = await authenticatedFetch(
    `http://localhost:8080/api/v1/${path}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal,
      cache: "no-store",
    },
  );
  return readApiResponse<T>(
    response,
    "Unable to load your attendance. Please try again.",
  );
}

export function getStudentAttendanceOptions(
  signal: AbortSignal,
): Promise<StudentAttendanceOptions> {
  return attendanceRequest<StudentAttendanceOptions>(
    "student/result-options",
    signal,
  );
}

export function getStudentAttendancePage(
  period: StudentAttendancePeriod,
  page: number,
  signal: AbortSignal,
): Promise<StudentAttendancePage> {
  const query = new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
    page: String(page),
  });
  return attendanceRequest<StudentAttendancePage>(
    `student/attendance?${query.toString()}`,
    signal,
  );
}
