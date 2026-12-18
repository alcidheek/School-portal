package model

import (
	"github.com/google/uuid"
	"time"
)

type ResultPeriod struct {
	ClassID           uuid.UUID `json:"class_id"`
	AcademicSessionID uuid.UUID `json:"academic_session_id"`
	TermID            uuid.UUID `json:"term_id"`
	SubjectID         uuid.UUID `json:"subject_id"`
}
type ResultBatch struct {
	ResultPeriod
	SubjectName     string     `json:"subject_name"`
	Status          string     `json:"status"`
	SubmittedBy     *uuid.UUID `json:"submitted_by"`
	SubmittedAt     *time.Time `json:"submitted_at"`
	ReviewedBy      *uuid.UUID `json:"reviewed_by"`
	ReviewedAt      *time.Time `json:"reviewed_at"`
	RejectionReason *string    `json:"rejection_reason"`
}
type ResultEvent struct {
	SubjectID  uuid.UUID `json:"subject_id"`
	Action     string    `json:"action"`
	ActorID    uuid.UUID `json:"actor_id"`
	Reason     *string   `json:"reason"`
	OccurredAt time.Time `json:"occurred_at"`
}
type ResultPublication struct {
	ResultPeriod
	ResultVersionID *uuid.UUID `json:"result_version_id,omitempty"`
	PublishedBy     uuid.UUID  `json:"published_by"`
	PublishedAt     time.Time  `json:"published_at"`
}

type ClassResultVersion struct {
	ID                              uuid.UUID  `json:"id"`
	ClassID                         uuid.UUID  `json:"class_id"`
	AcademicSessionID               uuid.UUID  `json:"academic_session_id"`
	TermID                          uuid.UUID  `json:"term_id"`
	VersionNumber                   int        `json:"version_number"`
	Status                          string     `json:"status"`
	CompiledBy                      uuid.UUID  `json:"compiled_by"`
	CompiledAt                      time.Time  `json:"compiled_at"`
	ClassTeacherSignedBy            *uuid.UUID `json:"class_teacher_signed_by"`
	ClassTeacherSignedAt            *time.Time `json:"class_teacher_signed_at"`
	ClassTeacherSignerName          string     `json:"class_teacher_signer_name,omitempty"`
	AdminApprovedBy                 *uuid.UUID `json:"admin_approved_by"`
	AdminApprovedAt                 *time.Time `json:"admin_approved_at"`
	AdministratorSignerName         string     `json:"administrator_signer_name,omitempty"`
	ClassTeacherSignatureObjectKey  *string    `json:"-"`
	AdministratorSignatureObjectKey *string    `json:"-"`
}

type ClassResultStudent struct {
	Student                 EntityReference `json:"student"`
	AdmissionNumber         string          `json:"admission_number"`
	TotalScore              float64         `json:"total_score"`
	AverageScore            float64         `json:"average_score"`
	RequiredSubjectIDs      []uuid.UUID     `json:"required_subject_ids"`
	ClassPosition           int             `json:"class_position"`
	RankCohortSize          int             `json:"rank_cohort_size"`
	ClassTeacherRemark      string          `json:"class_teacher_remark"`
	AdminRemark             string          `json:"administrator_remark"`
	AttendancePresent       *int            `json:"attendance_present"`
	AttendanceExpected      *int            `json:"attendance_expected"`
	AttendanceRecordedCount *int            `json:"attendance_recorded_count"`
}

type ClassResultSubject struct {
	Student    EntityReference `json:"student"`
	Subject    EntityReference `json:"subject"`
	CAScore    float64         `json:"ca_score"`
	ExamScore  float64         `json:"exam_score"`
	TotalScore float64         `json:"total_score"`
	Grade      string          `json:"grade"`
}

type ClassResultVersionEvent struct {
	Action     string    `json:"action"`
	ActorID    uuid.UUID `json:"actor_id"`
	Reason     *string   `json:"reason"`
	OccurredAt time.Time `json:"occurred_at"`
}

type ClassResultReview struct {
	Version  ClassResultVersion        `json:"version"`
	Students []ClassResultStudent      `json:"students"`
	Subjects []ClassResultSubject      `json:"subjects"`
	Events   []ClassResultVersionEvent `json:"events"`
}

type PublishedReportCardSubject struct {
	Subject    EntityReference `json:"subject"`
	CAScore    float64         `json:"ca_score"`
	ExamScore  float64         `json:"exam_score"`
	TotalScore float64         `json:"total_score"`
	Grade      string          `json:"grade"`
}

type PublishedClassReportCard struct {
	Version                 ClassResultVersion           `json:"version"`
	Publication             ResultPublication            `json:"publication"`
	Student                 ClassResultStudent           `json:"student"`
	ClassTeacherSignerName  string                       `json:"class_teacher_signer_name"`
	AdministratorSignerName string                       `json:"administrator_signer_name"`
	Class                   EntityReference              `json:"class"`
	AcademicSession         EntityReference              `json:"academic_session"`
	Term                    EntityReference              `json:"term"`
	Subjects                []PublishedReportCardSubject `json:"subjects"`
}

type ResultReview struct {
	Batches     []ResultBatch         `json:"batches"`
	Results     []ResultDetails       `json:"results"`
	Events      []ResultEvent         `json:"events"`
	Students    []ResultReviewStudent `json:"students"`
	Publication *ResultPublication    `json:"publication"`
}

type ResultReviewStudent struct {
	EntityReference
	AdmissionNumber string `json:"admission_number"`
}

type ResultTermOption struct {
	EntityReference
	AcademicSessionID uuid.UUID `json:"academic_session_id"`
}
type ResultAssignmentOption struct {
	TermID            uuid.UUID `json:"term_id"`
	ClassID           uuid.UUID `json:"class_id"`
	SubjectID         uuid.UUID `json:"subject_id"`
	AcademicSessionID uuid.UUID `json:"academic_session_id"`
	ClassName         string    `json:"class_name"`
	SubjectName       string    `json:"subject_name"`
}
type ClassTeacherAssignmentOption struct {
	ClassID           uuid.UUID `json:"class_id"`
	AcademicSessionID uuid.UUID `json:"academic_session_id"`
	TermID            uuid.UUID `json:"term_id"`
	ClassName         string    `json:"class_name"`
}
type ResultOptions struct {
	Sessions         []EntityReference              `json:"sessions"`
	Terms            []ResultTermOption             `json:"terms"`
	Assignments      []ResultAssignmentOption       `json:"assignments"`
	ClassAssignments []ClassTeacherAssignmentOption `json:"class_assignments"`
}
