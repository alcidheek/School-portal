package service

import (
	"context"
	"errors"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestTeacherProfileUpdatesPermittedFields(t *testing.T) {
	s, db, ctx := userSecurityFixture(t, true)
	id := seedAccount(t, db, "teacher@example.com", model.RoleTeacher, true)

	before, err := s.CurrentUser(ctx, id)
	if err != nil {
		t.Fatal(err)
	}

	err = s.UpdateOwnProfile(ctx, id, UpdateOwnProfileRequest{
		FullName: ptr(" Updated Teacher "),
		Phone:    ptr("+2348098765432"),
	})
	if err != nil {
		t.Fatal(err)
	}

	after, err := s.CurrentUser(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if after.FullName != "Updated Teacher" || after.Phone != "+2348098765432" {
		t.Fatalf("profile did not persist: %+v", after)
	}
	if after.Email != before.Email || after.Role != before.Role ||
		after.IsActive != before.IsActive ||
		after.PasswordHash != before.PasswordHash {
		t.Fatal("protected account fields changed")
	}
	if (after.EmployeeNumber == nil) != (before.EmployeeNumber == nil) {
		t.Fatal("staff ID changed")
	}
	if after.EmployeeNumber != nil &&
		*after.EmployeeNumber != *before.EmployeeNumber {
		t.Fatal("staff ID changed")
	}
}

func TestTeacherProfileRejectsOtherRolesAndInactiveAccounts(t *testing.T) {
	s, db, ctx := userSecurityFixture(t, true)
	for _, tc := range []struct {
		email  string
		role   model.Role
		active bool
		want   error
	}{
		{"admin@example.com", model.RoleAdmin, true, ErrResourceForbidden},
		{"student@example.com", model.RoleStudent, true, ErrResourceForbidden},
		{"inactive@example.com", model.RoleTeacher, false, ErrInactiveAccount},
	} {
		id := seedAccount(t, db, tc.email, tc.role, tc.active)
		err := s.UpdateOwnProfile(ctx, id, UpdateOwnProfileRequest{
			FullName: ptr("Changed"),
		})
		if !errors.Is(err, tc.want) {
			t.Fatalf("%s: got %v, want %v", tc.email, err, tc.want)
		}
		var name string
		if err := db.QueryRow(
			`SELECT full_name FROM users WHERE id=$1`, id,
		).Scan(&name); err != nil {
			t.Fatal(err)
		}
		if name != "Original" {
			t.Fatalf("%s: rejected update changed profile", tc.email)
		}
	}
}

func TestTeacherProfileValidatesBeforeStorage(t *testing.T) {
	s := &UserService{}
	for _, req := range []UpdateOwnProfileRequest{
		{},
		{FullName: ptr(" ")},
		{Phone: ptr("invalid")},
	} {
		if err := s.UpdateOwnProfile(
			context.Background(), uuid.New(), req,
		); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("invalid request: %v", err)
		}
	}
}
