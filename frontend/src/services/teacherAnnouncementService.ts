import { resultRequest } from "./resultService";

export type TeacherAcademicPeriod = {
  academic_session_id: string;
  term_id: string;
  academic_session_name: string;
  term_name: string;
  term_start_date: string;
  term_end_date: string;
};

export type TeacherAnnouncementClass = {
  id: string;
  name: string;
};

export type TeacherAnnouncement = {
  id: string;
  created_by: string;
  title: string;
  message: string;
  audience: "CLASSES";
  class_ids: string[];
  created_at: string;
  published_at: string | null;
};

export type TeacherAnnouncementInput = {
  title: string;
  message: string;
  audience: "CLASSES";
  class_ids: string[];
};

type ClassListResponse = {
  classes: TeacherAnnouncementClass[];
};

type SubjectAssignment = {
  class: TeacherAnnouncementClass;
};

export async function getTeacherActivePeriod() {
  return resultRequest<TeacherAcademicPeriod>("teacher/academic-period");
}

export async function listTeacherAnnouncementClasses(
  period: TeacherAcademicPeriod,
) {
  const query = new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  }).toString();

  const [classTeacherResult, subjectAssignments] = await Promise.all([
    resultRequest<ClassListResponse>(`teacher/classes?${query}`),
    resultRequest<SubjectAssignment[]>(`teacher/subject-assignments?${query}`),
  ]);

  const classesById = new Map<string, TeacherAnnouncementClass>();

  for (const schoolClass of classTeacherResult.classes) {
    classesById.set(schoolClass.id, schoolClass);
  }
  for (const assignment of subjectAssignments) {
    classesById.set(assignment.class.id, assignment.class);
  }

  return [...classesById.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export async function listTeacherAnnouncements() {
  const response = await resultRequest<{
    announcements: TeacherAnnouncement[];
  }>("teacher/announcements");

  return response.announcements;
}

export function createTeacherAnnouncementDraft(
  input: TeacherAnnouncementInput,
) {
  return resultRequest<TeacherAnnouncement>(
    "teacher/announcements",
    "POST",
    input,
  );
}

export function updateTeacherAnnouncementDraft(
  id: string,
  input: TeacherAnnouncementInput,
) {
  return resultRequest<void>(
    `teacher/announcements/${encodeURIComponent(id)}`,
    "PATCH",
    input,
  );
}

export function publishTeacherAnnouncement(id: string) {
  return resultRequest<void>(
    `teacher/announcements/${encodeURIComponent(id)}/publish`,
    "POST",
  );
}

export function deleteTeacherAnnouncement(id: string) {
  return resultRequest<void>(
    `teacher/announcements/${encodeURIComponent(id)}`,
    "DELETE",
  );
}
