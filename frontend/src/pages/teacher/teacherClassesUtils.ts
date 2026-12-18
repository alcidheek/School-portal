import type { TeacherStudentClass } from "../../services/teacherStudentService";
import type { TeacherSubjectClass } from "../../services/teacherSubjectService";

export type TeacherClassAssignment = {
  id: string;
  name: string;
  studentCount: number;
  isClassTeacher: boolean;
  subjects: string[];
};

export type ClassRoleFilter = "all" | "class" | "subject" | "both";

export function buildClassAssignments(
  classes: TeacherStudentClass[],
  assignments: TeacherSubjectClass[],
): TeacherClassAssignment[] {
  const subjectsByClass = new Map<string, Map<string, string>>();
  for (const assignment of assignments) {
    let subjects = subjectsByClass.get(assignment.class.id);
    if (!subjects) {
      subjects = new Map();
      subjectsByClass.set(assignment.class.id, subjects);
    }
    subjects.set(assignment.subject.id, assignment.subject.name);
  }

  return classes.map((item) => ({
    id: item.id,
    name: item.name,
    studentCount: item.student_count,
    isClassTeacher: item.assignment_role === "CLASS_TEACHER",
    subjects: [...(subjectsByClass.get(item.id)?.values() ?? [])]
      .sort((a, b) => a.localeCompare(b)),
  }));
}

export function filterClassAssignments(
  assignments: TeacherClassAssignment[],
  search: string,
  role: ClassRoleFilter,
): TeacherClassAssignment[] {
  const query = search.trim().toLowerCase();
  return assignments.filter((item) => {
    const isSubjectTeacher = item.subjects.length > 0;
    const matchesRole = role === "all" ||
      (role === "class" && item.isClassTeacher) ||
      (role === "subject" && isSubjectTeacher) ||
      (role === "both" && item.isClassTeacher && isSubjectTeacher);
    return matchesRole && item.name.toLowerCase().includes(query);
  });
}
