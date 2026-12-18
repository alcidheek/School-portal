package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func (s *UserService) GetStudentProfile(
	ctx context.Context,
	actor uuid.UUID,
	studentID uuid.UUID,
) (*model.StudentProfile, error) {
	user, err := activeAcademicActor(
		ctx, s.userRepo, actor, model.RoleAdmin, model.RoleStudent,
	)
	if err != nil {
		return nil, err
	}
	if user.Role == model.RoleStudent && actor != studentID {
		return nil, ErrResourceForbidden
	}
	if studentID == uuid.Nil {
		return nil, fmt.Errorf("%w: student ID is required", ErrInvalidInput)
	}

	profile, err := s.userRepo.GetStudentProfile(ctx, studentID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get student profile: %w", err)
	}
	return profile, nil
}
