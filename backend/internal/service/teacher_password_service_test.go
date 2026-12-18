package service

import (
	"errors"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"golang.org/x/crypto/bcrypt"
)

func TestTeacherPasswordChange(t *testing.T) {
	testSelfServicePasswordChange(t, model.RoleTeacher)
}

func TestStudentPasswordChange(t *testing.T) {
	testSelfServicePasswordChange(t, model.RoleStudent)
}

func testSelfServicePasswordChange(t *testing.T, role model.Role) {
	t.Helper()
	s, db, ctx := userSecurityFixture(t, true)
	id := seedAccount(t, db, "password@example.com", role, true)
	next := "TeacherNewPassword2!"

	before, err := s.CurrentUser(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	var beforeVersion int64
	if err := db.QueryRow(
		`SELECT token_version FROM users WHERE id=$1`, id,
	).Scan(&beforeVersion); err != nil {
		t.Fatal(err)
	}
	if err := s.ChangePassword(
		ctx, id, "wrong", next, next,
	); !errors.Is(err, ErrCurrentPassword) {
		t.Fatalf("incorrect current password: %v", err)
	}
	if err := s.ChangePassword(
		ctx, id, accountPassword, next, next,
	); err != nil {
		t.Fatal(err)
	}

	after, err := s.CurrentUser(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if err := bcrypt.CompareHashAndPassword(
		[]byte(after.PasswordHash), []byte(next),
	); err != nil {
		t.Fatal("new password was not saved correctly")
	}
	if bcrypt.CompareHashAndPassword(
		[]byte(after.PasswordHash), []byte(accountPassword),
	) == nil {
		t.Fatal("old password still matches")
	}
	var afterVersion int64
	if err := db.QueryRow(
		`SELECT token_version FROM users WHERE id=$1`, id,
	).Scan(&afterVersion); err != nil {
		t.Fatal(err)
	}
	if afterVersion <= beforeVersion {
		t.Fatal("existing sessions were not invalidated")
	}
	if after.Email != before.Email || after.Role != before.Role {
		t.Fatal("password change altered account identity")
	}
}

func TestPasswordRejectsInactiveStudentsAndTeachers(t *testing.T) {
	s, db, ctx := userSecurityFixture(t, true)
	for _, tc := range []struct {
		email  string
		role   model.Role
		active bool
		want   error
	}{
		{"student@example.com", model.RoleStudent, false, ErrInactiveAccount},
		{"inactive@example.com", model.RoleTeacher, false, ErrInactiveAccount},
	} {
		id := seedAccount(t, db, tc.email, tc.role, tc.active)
		next := "TeacherNewPassword2!"
		err := s.ChangePassword(ctx, id, accountPassword, next, next)
		if !errors.Is(err, tc.want) {
			t.Fatalf("%s: got %v, want %v", tc.email, err, tc.want)
		}
		var hash string
		if err := db.QueryRow(
			`SELECT password_hash FROM users WHERE id=$1`, id,
		).Scan(&hash); err != nil {
			t.Fatal(err)
		}
		if err := bcrypt.CompareHashAndPassword(
			[]byte(hash), []byte(accountPassword),
		); err != nil {
			t.Fatal("rejected change altered the password")
		}
	}
}
