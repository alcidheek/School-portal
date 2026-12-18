package model

import (
	"time"

	"github.com/google/uuid"
)

// TimetableWeekday follows ISO weekday numbering: Monday=1 through Friday=5.
type TimetableWeekday int

const (
	TimetableMonday TimetableWeekday = iota + 1
	TimetableTuesday
	TimetableWednesday
	TimetableThursday
	TimetableFriday
)

type LessonStatus string

const (
	LessonUpcoming  LessonStatus = "UPCOMING"
	LessonOngoing   LessonStatus = "ONGOING"
	LessonCompleted LessonStatus = "COMPLETED"
)

// TimetableEntry describes a recurring lesson within one academic term.
type TimetableEntry struct {
	ID                uuid.UUID        `json:"id"`
	AcademicSessionID uuid.UUID        `json:"academic_session_id"`
	TermID            uuid.UUID        `json:"term_id"`
	ClassID           uuid.UUID        `json:"class_id"`
	SubjectID         uuid.UUID        `json:"subject_id"`
	TeacherID         uuid.UUID        `json:"teacher_id"` // References users.id.
	DayOfWeek         TimetableWeekday `json:"day_of_week"`
	// Times are school-local wall-clock values formatted as HH:MM:SS.
	// PostgreSQL stores these values as TIME WITHOUT TIME ZONE.
	StartTime string    `json:"start_time"`
	EndTime   string    `json:"end_time"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// TimetableEntryDetails adds display names without persisting duplicate data.
// Status is calculated for today's lessons only and is never stored.
type TimetableEntryDetails struct {
	TimetableEntry
	ClassName           string       `json:"class_name"`
	SubjectName         string       `json:"subject_name"`
	AcademicSessionName string       `json:"academic_session_name"`
	TermName            TermName     `json:"term_name"`
	Status              LessonStatus `json:"status,omitempty"`
}

// TimetableFilter scopes repository reads. TeacherID must be derived from the
// authenticated account for teacher-facing requests.
type TimetableFilter struct {
	AcademicSessionID uuid.UUID
	TermID            uuid.UUID
	ClassID           uuid.UUID
	TeacherID         uuid.UUID
	DayOfWeek         TimetableWeekday
}

// TimetableTimeWindow supports future reminder queries using a half-open
// school-local start-time window [StartTime, EndTime) on a given weekday.
// Queries must also restrict results to the applicable academic session/term.
type TimetableTimeWindow struct {
	AcademicSessionID uuid.UUID
	TermID            uuid.UUID
	DayOfWeek         TimetableWeekday
	StartTime         string
	EndTime           string
}
