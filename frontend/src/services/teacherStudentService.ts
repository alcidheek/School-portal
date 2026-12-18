import { authenticatedFetch } from "./authSession";
import { readApiResponse } from "./apiResponse";
import { resultRequest } from "./resultService";
import type { TeacherAcademicPeriod } from "./teacherAnnouncementService";

type StudentPeriod = Pick<
  TeacherAcademicPeriod,
  "academic_session_id" | "term_id"
>;

export type TeacherStudentClass = {
  id: string;
  name: string;
  assignment_role: "CLASS_TEACHER" | "SUBJECT_TEACHER";
  student_count: number;
};

export type TeacherStudent = {
  id: string;
  name: string;
  admission_number: string;
  is_active: boolean;
  phone?: string;
  guardian_phone?: string;
};

export type TeacherStudentClassesResponse = StudentPeriod & {
  classes: TeacherStudentClass[];
};

export type TeacherStudentRosterResponse = StudentPeriod & {
  class: TeacherStudentClass;
  students: TeacherStudent[];
  total: number;
  page: number;
  page_size: number;
};

export type TeacherStudentFilters = {
  search?: string;
  status?: "all" | "active" | "inactive";
  page?: number;
  page_size?: number;
};

function studentQuery(
  period: StudentPeriod,
  filters: TeacherStudentFilters = {},
) {
  if (!period.academic_session_id || !period.term_id) {
    throw new Error("An active academic session and term are required.");
  }
  const query = new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  });
  if (filters.search) query.set("search", filters.search.trim());
  if (filters.status) query.set("status", filters.status);
  if (filters.page !== undefined) query.set("page", String(filters.page));
  if (filters.page_size !== undefined) {
    query.set("page_size", String(filters.page_size));
  }
  return query.toString();
}

export function getTeacherStudentClasses(
  period: StudentPeriod,
): Promise<TeacherStudentClassesResponse> {
  return resultRequest(
    `teacher/my-students/classes?${studentQuery(period)}`,
  );
}

export function getTeacherStudentRoster(
  classId: string,
  period: StudentPeriod,
  filters: TeacherStudentFilters = {},
): Promise<TeacherStudentRosterResponse> {
  if (!classId) throw new Error("Select an assigned class.");
  return resultRequest(
    `teacher/my-students/classes/${encodeURIComponent(classId)}/students?${studentQuery(period, filters)}`,
  );
}

export async function exportTeacherStudents(
  classId: string,
  period: StudentPeriod,
  filters: Pick<TeacherStudentFilters, "search" | "status"> = {},
): Promise<Blob> {
  if (!classId) throw new Error("Select an assigned class.");
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");

  const query = studentQuery(period, {
    search: filters.search,
    status: filters.status,
  });
  const response = await authenticatedFetch(
    `http://localhost:8080/api/v1/teacher/my-students/classes/${encodeURIComponent(classId)}/students/export?${query}`,
    {
      method: "GET",
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!response.ok) {
    await readApiResponse(response, "Unable to export the student list.");
  }
  if (response.headers.get("Content-Type")?.split(";")[0].trim() !== "text/csv") {
    throw new Error("The student export could not be read.");
  }
  return response.blob();
}
