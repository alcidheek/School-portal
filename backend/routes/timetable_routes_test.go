package routes

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alcidheek/school-portal/internal/auth"
	"github.com/alcidheek/school-portal/internal/handler"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type routeTimetableFake struct {
	calls          int
	operation      string
	actor, entryID uuid.UUID
}

func (f *routeTimetableFake) record(operation string, actor uuid.UUID) {
	f.calls++
	f.operation, f.actor = operation, actor
}
func (f *routeTimetableFake) Create(_ context.Context, actor uuid.UUID, _ service.TimetableInput) (*model.TimetableEntry, error) {
	f.record("create", actor)
	return &model.TimetableEntry{ID: uuid.New()}, nil
}
func (f *routeTimetableFake) GetByID(_ context.Context, actor, id uuid.UUID) (*model.TimetableEntryDetails, error) {
	f.record("get", actor)
	f.entryID = id
	return &model.TimetableEntryDetails{TimetableEntry: model.TimetableEntry{ID: id}}, nil
}
func (f *routeTimetableFake) List(_ context.Context, actor uuid.UUID, _ model.TimetableFilter) ([]model.TimetableEntryDetails, error) {
	f.record("list", actor)
	return []model.TimetableEntryDetails{}, nil
}
func (f *routeTimetableFake) Update(_ context.Context, actor, id uuid.UUID, _ service.TimetablePatch) (*model.TimetableEntry, error) {
	f.record("update", actor)
	f.entryID = id
	return &model.TimetableEntry{ID: id}, nil
}
func (f *routeTimetableFake) Delete(_ context.Context, actor, id uuid.UUID) error {
	f.record("delete", actor)
	f.entryID = id
	return nil
}
func (f *routeTimetableFake) TeacherWeek(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("week", actor)
	return []model.TimetableEntryDetails{}, nil
}
func (f *routeTimetableFake) TeacherToday(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("today", actor)
	return []model.TimetableEntryDetails{}, nil
}
func (f *routeTimetableFake) StudentWeek(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("student-week", actor)
	return []model.TimetableEntryDetails{}, nil
}

func (f *routeTimetableFake) StudentToday(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("student-today", actor)
	return []model.TimetableEntryDetails{}, nil
}

func TestTimetableRoutesSecurity(t *testing.T) {
	const secret = "timetable-route-test-secret"
	account := &mediaAuthDB{user: model.User{ID: uuid.New(), Role: model.RoleAdmin, IsActive: true}}
	db := sql.OpenDB(account)
	t.Cleanup(func() { db.Close() })
	users := handler.NewUserHandler(service.NewUserService(repository.NewUserRepository(db), secret))
	f := &routeTimetableFake{}
	router := SetupRoutesWithTimetable(users, nil, nil, nil, nil, nil, nil, nil, nil, nil, handler.NewTimetableHandler(f), secret)
	id := uuid.New()
	endpoints := []struct {
		method, path, operation string
		role                    model.Role
		status                  int
	}{
		{"POST", "/api/v1/admin/timetable", "create", model.RoleAdmin, 201},
		{"GET", "/api/v1/admin/timetable", "list", model.RoleAdmin, 200},
		{"GET", "/api/v1/admin/timetable/" + id.String(), "get", model.RoleAdmin, 200},
		{"PATCH", "/api/v1/admin/timetable/" + id.String(), "update", model.RoleAdmin, 200},
		{"DELETE", "/api/v1/admin/timetable/" + id.String(), "delete", model.RoleAdmin, 204},
		{"GET", "/api/v1/teacher/timetable", "week", model.RoleTeacher, 200},
		{"GET", "/api/v1/teacher/timetable/today", "today", model.RoleTeacher, 200},
		{"GET", "/api/v1/student/timetable", "student-week", model.RoleStudent, 200},
		{"GET", "/api/v1/student/timetable/today", "student-today", model.RoleStudent, 200},
	}
	call := func(method, path, token string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(`{}`))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	token := func() string {
		t.Helper()
		token, err := auth.GenerateToken(&account.user, secret)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	for _, ep := range endpoints {
		for _, invalid := range []string{"", "invalid-token"} {
			before := f.calls
			w := call(ep.method, ep.path, invalid)
			if w.Code != http.StatusUnauthorized || f.calls != before {
				t.Fatalf("unauthenticated %s %s: %d %s", ep.method, ep.path, w.Code, w.Body)
			}
		}
	}
	for _, role := range []model.Role{model.RoleAdmin, model.RoleTeacher, model.RoleStudent} {
		account.user.Role = role
		for _, ep := range endpoints {
			before, want := f.calls, ep.status
			if role != ep.role {
				want = http.StatusForbidden
			}
			w := call(ep.method, ep.path, token())
			if w.Code != want {
				t.Fatalf("%s %s %s: %d %s", role, ep.method, ep.path, w.Code, w.Body)
			}
			if want == http.StatusForbidden {
				if f.calls != before {
					t.Fatal("forbidden request reached timetable service")
				}
			} else {
				if f.calls != before+1 || f.operation != ep.operation || f.actor != account.user.ID {
					t.Fatalf("incorrect handler or identity for %s: %+v", ep.path, f)
				}
				if (ep.operation == "get" || ep.operation == "update" || ep.operation == "delete") && f.entryID != id {
					t.Fatal("route did not populate entry ID")
				}
			}
		}
	}
	for _, ep := range endpoints {
		account.user.Role = ep.role
		before := f.calls
		account.user.IsActive = false
		w := call(ep.method, ep.path, token())
		if w.Code != http.StatusForbidden || f.calls != before {
			t.Fatalf("inactive %s: %d %s", ep.path, w.Code, w.Body)
		}
		account.user.IsActive = true
		account.revoked = true
		w = call(ep.method, ep.path, token())
		if w.Code != http.StatusUnauthorized || f.calls != before {
			t.Fatalf("revoked %s: %d %s", ep.path, w.Code, w.Body)
		}
		account.revoked = false
	}
	// A token issued before the role changes must not retain its old privileges.
	account.user.Role = model.RoleAdmin
	stale := token()
	account.user.Role = model.RoleTeacher
	before := f.calls
	w := call("POST", "/api/v1/admin/timetable", stale)
	if w.Code < 400 || f.calls != before {
		t.Fatalf("stale role bypass: %d %s", w.Code, w.Body)
	}
	// Unsupported teacher writes never reach a mutation handler.
	for _, method := range []string{"POST", "PATCH", "DELETE"} {
		w := call(method, "/api/v1/teacher/timetable", token())
		if w.Code != http.StatusMethodNotAllowed || f.calls != before {
			t.Fatalf("teacher mutation %s: %d", method, w.Code)
		}
	}
}
