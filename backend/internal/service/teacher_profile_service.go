package service

import (
	"context"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type UpdateOwnProfileRequest struct {
	FullName *string `json:"full_name"`
	Phone    *string `json:"phone"`
}

func (s *UserService) UpdateOwnProfile(
	ctx context.Context,
	actor uuid.UUID,
	req UpdateOwnProfileRequest,
) error {
	if actor == uuid.Nil || (req.FullName == nil && req.Phone == nil) {
		return ErrInvalidInput
	}

	update := model.UpdateUserRequest{}
	if req.FullName != nil {
		name, err := validateName(*req.FullName)
		if err != nil {
			return err
		}
		update.FullName = &name
	}
	if req.Phone != nil {
		phone, err := validatePhone(*req.Phone)
		if err != nil {
			return err
		}
		update.Phone = &phone
	}

	tx, err := s.beginAccountTx(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	user, err := s.userRepo.GetUserByIDTx(ctx, actor, tx)
	if err != nil {
		return err
	}
	if !user.IsActive {
		return ErrInactiveAccount
	}
	if user.Role != model.RoleTeacher {
		return ErrResourceForbidden
	}
	if err = s.userRepo.UpdateUserTx(ctx, actor, update, tx); err != nil {
		return err
	}
	return tx.Commit()
}
