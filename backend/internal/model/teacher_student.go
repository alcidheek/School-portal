package model

import "github.com/google/uuid"

type TeacherStudentAssignmentRole string

const (
	TeacherStudentClassTeacher   TeacherStudentAssignmentRole = "CLASS_TEACHER"
	TeacherStudentSubjectTeacher TeacherStudentAssignmentRole = "SUBJECT_TEACHER"
)

// A class appears once, with Class Teacher permissions taking precedence.
type TeacherStudentClass struct {
	ID             uuid.UUID                    `json:"id"`
	Name           string                       `json:"name"`
	AssignmentRole TeacherStudentAssignmentRole `json:"assignment_role"`
	StudentCount   int                          `json:"student_count"`
}

// Both phone fields must remain nil for subject-only access.
// For Class Teachers, empty values mean "Not recorded."
type TeacherStudent struct {
	ID              uuid.UUID `json:"id"`
	Name            string    `json:"name"`
	AdmissionNumber string    `json:"admission_number"`
	IsActive        bool      `json:"is_active"`
	Phone           *string   `json:"phone,omitempty"`
	GuardianPhone   *string   `json:"guardian_phone,omitempty"`
}

type TeacherStudentClassesResponse struct {
	AcademicSessionID uuid.UUID             `json:"academic_session_id"`
	TermID            uuid.UUID             `json:"term_id"`
	Classes           []TeacherStudentClass `json:"classes"`
}

type TeacherStudentRosterResponse struct {
	AcademicSessionID uuid.UUID           `json:"academic_session_id"`
	TermID            uuid.UUID           `json:"term_id"`
	Class             TeacherStudentClass `json:"class"`
	Students          []TeacherStudent    `json:"students"`
	Total             int                 `json:"total"`
	Page              int                 `json:"page"`
	PageSize          int                 `json:"page_size"`
}
