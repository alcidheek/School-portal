package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type studentAttendancePageStore interface {
	GetStudentAttendancePage(
		context.Context,
		uuid.UUID, uuid.UUID, uuid.UUID,
		int,
	) (*model.StudentAttendancePage, error)
}

// StudentPage reads attendance for an authenticated student's enrolled term.
func (s *AttendanceService) StudentPage(
	ctx context.Context,
	studentID, sessionID, termID uuid.UUID,
	page int,
) (*model.StudentAttendancePage, error) {
	if _, err := activeAcademicActor(
		ctx, s.users, studentID, model.RoleStudent,
	); err != nil {
		return nil, err
	}
	if sessionID == uuid.Nil || termID == uuid.Nil {
		return nil, invalidAttendance(
			"academic_session_id and term_id are required",
		)
	}
	if page < 1 || page > 1_000_000 {
		return nil, invalidAttendance("page must be between 1 and 1000000")
	}

	store, ok := s.records.(studentAttendancePageStore)
	if !ok {
		return nil, fmt.Errorf("student attendance pagination is unavailable")
	}
	result, err := store.GetStudentAttendancePage(
		ctx, studentID, sessionID, termID, page,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrResourceForbidden
	}
	if err != nil {
		return nil, fmt.Errorf("get student attendance page: %w", err)
	}
	return result, nil
}
