package service

import (
	"context"
	"errors"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
)

func TestSelectiveCorrectionValidatesSelectionBeforeStorage(t *testing.T) {
	s := &ResultService{}
	id := uuid.New()
	for _, subjects := range [][]uuid.UUID{nil, {uuid.Nil}, {id, id}} {
		_, err := s.ReturnClassResult(context.Background(), uuid.New(), uuid.New(), "Correct scores", subjects...)
		if !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("invalid selection accepted: %v", err)
		}
	}
}

func TestSelectiveCorrectionRejectsNonAdministrators(t *testing.T) {
	_, db, ctx := userSecurityFixture(t, true)
	s := &ResultService{userRepo: repository.NewUserRepository(db)}
	for _, tc := range []struct {
		name   string
		role   model.Role
		active bool
	}{
		{"teacher", model.RoleTeacher, true},
		{"student", model.RoleStudent, true},
		{"inactive-admin", model.RoleAdmin, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			actor := seedAccount(t, db, tc.name+"@test.invalid", tc.role, tc.active)
			_, err := s.ReturnClassResult(ctx, actor, uuid.New(), "Correct scores", uuid.New())
			want := ErrResourceForbidden
			if !tc.active {
				want = ErrInactiveAccount
			}
			if !errors.Is(err, want) {
				t.Fatalf("got %v, want %v", err, want)
			}
		})
	}
}
