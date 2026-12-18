package service

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type studentAttendanceServiceFake struct {
	*attendanceFake
	actor                  model.User
	actorErr, pageErr      error
	result                 *model.StudentAttendancePage
	calls                  int
	student, session, term uuid.UUID
	page                   int
}

func (f *studentAttendanceServiceFake) GetUserByID(
	context.Context, uuid.UUID,
) (*model.User, error) {
	return &f.actor, f.actorErr
}

func (f *studentAttendanceServiceFake) GetStudentAttendancePage(
	_ context.Context,
	student, session, term uuid.UUID,
	page int,
) (*model.StudentAttendancePage, error) {
	f.calls++
	f.student, f.session, f.term, f.page = student, session, term, page
	return f.result, f.pageErr
}

func TestStudentAttendanceServicePage(t *testing.T) {
	for _, name := range []string{
		"valid", "missing identity", "teacher", "inactive",
		"deleted account", "account lookup failure",
		"missing session", "missing term", "zero page",
		"negative page", "excessive page",
		"unenrolled", "repository failure",
	} {
		t.Run(name, func(t *testing.T) {
			student, session, term := uuid.New(), uuid.New(), uuid.New()
			page := 2
			failure := errors.New("storage unavailable")
			f := &studentAttendanceServiceFake{
				attendanceFake: &attendanceFake{},
				actor: model.User{
					ID: student, Role: model.RoleStudent, IsActive: true,
				},
				result: &model.StudentAttendancePage{
					Attendance: []model.Attendance{},
					Page:       page,
					PageSize:   5,
				},
			}
			var wantErr error
			wantCalls := 0
			switch name {
			case "valid":
				wantCalls = 1
			case "missing identity":
				student = uuid.Nil
				wantErr = ErrAuthentication
			case "teacher":
				f.actor.Role = model.RoleTeacher
				wantErr = ErrResourceForbidden
			case "inactive":
				f.actor.IsActive = false
				wantErr = ErrInactiveAccount
			case "deleted account":
				f.actorErr = sql.ErrNoRows
				wantErr = ErrAuthentication
			case "account lookup failure":
				f.actorErr = failure
				wantErr = failure
			case "missing session":
				session = uuid.Nil
				wantErr = ErrInvalidAttendance
			case "missing term":
				term = uuid.Nil
				wantErr = ErrInvalidAttendance
			case "zero page":
				page = 0
				wantErr = ErrInvalidAttendance
			case "negative page":
				page = -1
				wantErr = ErrInvalidAttendance
			case "excessive page":
				page = 1_000_001
				wantErr = ErrInvalidAttendance
			case "unenrolled":
				f.pageErr = sql.ErrNoRows
				wantErr = ErrResourceForbidden
				wantCalls = 1
			case "repository failure":
				f.pageErr = failure
				wantErr = failure
				wantCalls = 1
			}

			s := NewAttendanceService(f, f, f, f, f)
			got, err := s.StudentPage(
				context.Background(), student, session, term, page,
			)
			if !errors.Is(err, wantErr) {
				t.Fatalf("got error %v, want %v", err, wantErr)
			}
			if f.calls != wantCalls {
				t.Fatalf("repository calls: got %d, want %d", f.calls, wantCalls)
			}
			if wantCalls == 1 &&
				(f.student != student || f.session != session ||
					f.term != term || f.page != page) {
				t.Fatal("repository received incorrect identity or period")
			}
			if wantErr == nil && got != f.result {
				t.Fatal("service changed the repository response")
			}
			if wantErr != nil && got != nil {
				t.Fatal("failed request returned attendance data")
			}
			if len(f.saved) != 0 {
				t.Fatal("student read unexpectedly wrote attendance")
			}
		})
	}
}
