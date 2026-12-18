import { resultRequest, type Reference } from "./resultService";
import {
  getTeacherStudentClasses,
  type TeacherStudentClassesResponse,
} from "./teacherStudentService";
import type { TeacherAcademicPeriod } from "./teacherAnnouncementService";

type SubjectPeriod = Pick<
  TeacherAcademicPeriod,
  "academic_session_id" | "term_id"
>;

type SubjectAssignment = {
  term_id: string;
  subject: Reference;
  class: Reference;
  academic_session: Reference;
};

export type TeacherSubjectClass = {
  subject: Reference;
  class: Reference;
  student_count: number;
};

export type TeacherSubjectsData = SubjectPeriod & {
  assignments: TeacherSubjectClass[];
  subject_count: number;
  assignment_count: number;
  student_count: number;
};

export async function getTeacherSubjects(
  period: SubjectPeriod,
  classes?: TeacherStudentClassesResponse,
): Promise<TeacherSubjectsData> {
  if (!period.academic_session_id || !period.term_id) {
    throw new Error("An active academic session and term are required.");
  }

  const query = new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  });
  const [assignments, classResponse] = await Promise.all([
    resultRequest<SubjectAssignment[]>(
      `teacher/subject-assignments?${query}`,
    ),
    classes ? Promise.resolve(classes) : getTeacherStudentClasses(period),
  ]);

  if (!Array.isArray(assignments) ||
      !Array.isArray(classResponse.classes) ||
      classResponse.academic_session_id !== period.academic_session_id ||
      classResponse.term_id !== period.term_id) {
    throw new Error("The academic period changed. Refresh your subjects.");
  }

  const counts = new Map(
    classResponse.classes.map((item) => [item.id, item.student_count]),
  );
  const rows = new Map<string, TeacherSubjectClass>();
  const assignedClasses = new Set<string>();
  const assignedSubjects = new Set<string>();

  for (const assignment of assignments) {
    if (assignment.term_id !== period.term_id ||
        assignment.academic_session.id !== period.academic_session_id) {
      throw new Error("An assignment belongs to a different academic period.");
    }

    const count = counts.get(assignment.class.id);
    if (count === undefined || !Number.isInteger(count) || count < 0) {
      throw new Error("Class assignments changed. Refresh your subjects.");
    }

    const key = JSON.stringify([
      assignment.class.id,
      assignment.subject.id,
    ]);
    rows.set(key, {
      subject: assignment.subject,
      class: assignment.class,
      student_count: count,
    });
    assignedClasses.add(assignment.class.id);
    assignedSubjects.add(assignment.subject.id);
  }

  const ordered = [...rows.values()].sort((a, b) =>
    a.subject.name.localeCompare(b.subject.name) ||
    a.class.name.localeCompare(b.class.name) ||
    a.subject.id.localeCompare(b.subject.id) ||
    a.class.id.localeCompare(b.class.id),
  );

  let studentCount = 0;
  for (const classID of assignedClasses) {
    studentCount += counts.get(classID)!;
  }

  return {
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
    assignments: ordered,
    subject_count: assignedSubjects.size,
    assignment_count: ordered.length,
    student_count: studentCount,
  };
}
