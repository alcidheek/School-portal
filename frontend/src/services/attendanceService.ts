
import { resultRequest } from "./resultService";

export type AttendanceStatus = "PRESENT" | "ABSENT";

export type AttendanceRecord = {
  id: string;
  student_id: string;
  class_id: string;
  academic_session_id: string;
  term_id: string;
  date: string;
  status: AttendanceStatus;
  recorded_by: string;
  created_at: string;
  updated_at: string;
};

export type AttendanceFilters = {
  class_id?: string;
  academic_session_id?: string;
  term_id?: string;
  date?: string;
  student_id?: string;
};

export type AttendanceResponse = {
  attendance: AttendanceRecord[];
};

export type AttendanceHistoryEntry = {
  date: string;
  present: number;
  absent: number;
};

export type TeacherAttendancePeriod = {
  academic_session_id: string;
  term_id: string;
};

export type TeacherAttendanceClass = {
  id: string;
  name: string;
};

export type AttendanceRosterStudent = {
  id: string;
  name: string;
  admission_number: string;
};

export type AttendanceMarkInput = {
  student_id: string;
  status: AttendanceStatus;
};

export type CreateAttendanceInput = TeacherAttendancePeriod & {
  class_id: string;
  date: string;
  students: AttendanceMarkInput[];
};

export async function getAttendance(
  filters: AttendanceFilters = {}
): Promise<AttendanceRecord[]> {
  const searchParameters = new URLSearchParams();

  if (filters.class_id) {
    searchParameters.set("class_id", filters.class_id);
  }

  if (filters.academic_session_id) {
    searchParameters.set(
      "academic_session_id",
      filters.academic_session_id
    );
  }

  if (filters.term_id) {
    searchParameters.set("term_id", filters.term_id);
  }

  if (filters.date) {
    searchParameters.set("date", filters.date);
  }

  if (filters.student_id) {
    searchParameters.set("student_id", filters.student_id);
  }

  const query = searchParameters.toString();

  const endpoint = query
    ? `admin/attendance?${query}`
    : "admin/attendance";

  const response = await resultRequest<AttendanceResponse>(
    endpoint,
    "GET"
  );

  return response.attendance;
}

export async function getTeacherAttendanceClasses(
  period: TeacherAttendancePeriod
): Promise<TeacherAttendanceClass[]> {
  const query = new URLSearchParams(period).toString();
  const response = await resultRequest<{ classes: TeacherAttendanceClass[] }>(
    `teacher/classes?${query}`
  );
  return response.classes;
}

export async function getTeacherAttendanceRoster(
  classID: string,
  period: TeacherAttendancePeriod
): Promise<AttendanceRosterStudent[]> {
  const query = new URLSearchParams(period).toString();
  const response = await resultRequest<{ students: AttendanceRosterStudent[] }>(
    `teacher/classes/${encodeURIComponent(classID)}/students?${query}`
  );
  return response.students;
}

export async function getTeacherAttendance(
  classID: string,
  period: TeacherAttendancePeriod,
  date: string
): Promise<AttendanceRecord[]> {
  const query = new URLSearchParams({
    ...period,
    class_id: classID,
    date,
  }).toString();
  const response = await resultRequest<AttendanceResponse>(
    `teacher/attendance?${query}`
  );
  return response.attendance;
}

export async function getTeacherAttendanceHistory(
  classID: string,
  period: TeacherAttendancePeriod
): Promise<AttendanceHistoryEntry[]> {
  const query = new URLSearchParams({
    ...period,
    class_id: classID,
  }).toString();
  const response = await resultRequest<{ history: AttendanceHistoryEntry[] }>(
    `teacher/attendance/history?${query}`
  );
  return response.history;
}

export async function submitTeacherAttendance(
  input: CreateAttendanceInput
): Promise<AttendanceRecord[]> {
  const response = await resultRequest<AttendanceResponse>(
    "teacher/attendance",
    "POST",
    input
  );
  return response.attendance;
}
