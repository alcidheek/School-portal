package model

import "github.com/google/uuid"

// StudentSubject describes an existing class offering.
// A nil teacher means no teacher is assigned.
type StudentSubject struct {
	Subject EntityReference  `json:"subject"`
	Teacher *EntityReference `json:"teacher"`
}

// StudentSubjectsResponse describes offerings for the student's active enrollment.
type StudentSubjectsResponse struct {
	AcademicSessionID uuid.UUID        `json:"academic_session_id"`
	TermID            uuid.UUID        `json:"term_id"`
	Class             EntityReference  `json:"class"`
	Subjects          []StudentSubject `json:"subjects"`
}
