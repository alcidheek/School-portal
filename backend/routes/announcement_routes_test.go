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

type announcementRouteFake struct {
	actor uuid.UUID
	calls int
}

func (f *announcementRouteFake) CreateDraft(_ context.Context, actor uuid.UUID, _ *model.Announcement) error {
	f.actor, f.calls = actor, f.calls+1
	return nil
}

func (f *announcementRouteFake) ListForManagement(_ context.Context, actor uuid.UUID) ([]model.Announcement, error) {
	f.actor, f.calls = actor, f.calls+1
	return []model.Announcement{}, nil
}

func (f *announcementRouteFake) ListForStudent(
	_ context.Context, actor uuid.UUID,
) ([]model.StudentAnnouncement, error) {
	f.actor, f.calls = actor, f.calls+1
	return []model.StudentAnnouncement{}, nil
}

func (f *announcementRouteFake) ListForStudentPage(
	_ context.Context,
	actor uuid.UUID,
	filter model.StudentAnnouncementFilter,
) (*model.StudentAnnouncementPage, error) {
	f.actor, f.calls = actor, f.calls+1
	return &model.StudentAnnouncementPage{
		Announcements: []model.StudentAnnouncement{},
		Page:          filter.Page,
		PageSize:      filter.PageSize,
	}, nil
}

func (f *announcementRouteFake) UpdateDraft(_ context.Context, actor uuid.UUID, _ *model.Announcement) error {
	f.actor, f.calls = actor, f.calls+1
	return nil
}

func (f *announcementRouteFake) Publish(_ context.Context, actor, _ uuid.UUID) error {
	f.actor, f.calls = actor, f.calls+1
	return nil
}

func (f *announcementRouteFake) SoftDelete(_ context.Context, actor, _ uuid.UUID) error {
	f.actor, f.calls = actor, f.calls+1
	return nil
}

func TestAnnouncementRoutesRoleGuardsAndIdentity(t *testing.T) {
	const secret = "announcement-route-test"
	account := &mediaAuthDB{user: model.User{ID: uuid.New(), Role: model.RoleAdmin, IsActive: true}}
	db := sql.OpenDB(account)
	t.Cleanup(func() { _ = db.Close() })
	users := handler.NewUserHandler(service.NewUserService(repository.NewUserRepository(db), secret))
	fake := &announcementRouteFake{}
	router := SetupRoutesWithAnnouncements(
		users, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		handler.NewAnnouncementHandler(fake), secret,
	)
	id := uuid.NewString()
	endpoints := []struct {
		method, path, body string
		role               model.Role
		status             int
	}{
		{"GET", "/api/v1/admin/announcements", "", model.RoleAdmin, http.StatusOK},
		{"POST", "/api/v1/admin/announcements", `{"title":"Notice","message":"Message","audience":"ALL"}`, model.RoleAdmin, http.StatusCreated},
		{"PATCH", "/api/v1/admin/announcements/" + id, `{"title":"Notice","message":"Message","audience":"ALL"}`, model.RoleAdmin, http.StatusNoContent},
		{"POST", "/api/v1/admin/announcements/" + id + "/publish", "", model.RoleAdmin, http.StatusNoContent},
		{"DELETE", "/api/v1/admin/announcements/" + id, "", model.RoleAdmin, http.StatusNoContent},
		{"GET", "/api/v1/teacher/announcements", "", model.RoleTeacher, http.StatusOK},
		{"GET", "/api/v1/student/announcements", "", model.RoleStudent, http.StatusOK},
		{"POST", "/api/v1/teacher/announcements", `{"title":"Notice","message":"Message","audience":"CLASSES","class_ids":["` + id + `"]}`, model.RoleTeacher, http.StatusCreated},
		{"PATCH", "/api/v1/teacher/announcements/" + id, `{"title":"Notice","message":"Message","audience":"CLASSES","class_ids":["` + id + `"]}`, model.RoleTeacher, http.StatusNoContent},
		{"POST", "/api/v1/teacher/announcements/" + id + "/publish", "", model.RoleTeacher, http.StatusNoContent},
		{"DELETE", "/api/v1/teacher/announcements/" + id, "", model.RoleTeacher, http.StatusNoContent},
	}
	call := func(ep struct {
		method, path, body string
		role               model.Role
		status             int
	}, role model.Role, token bool) *httptest.ResponseRecorder {
		account.user.Role = role
		request := httptest.NewRequest(ep.method, ep.path, strings.NewReader(ep.body))
		if token {
			value, err := auth.GenerateToken(&account.user, secret)
			if err != nil {
				t.Fatal(err)
			}
			request.Header.Set("Authorization", "Bearer "+value)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		return response
	}

	for _, ep := range endpoints {
		before := fake.calls
		if response := call(ep, ep.role, true); response.Code != ep.status {
			t.Fatalf("%s %s as %s: got %d, want %d (%s)", ep.method, ep.path, ep.role, response.Code, ep.status, response.Body)
		}
		if fake.calls != before+1 || fake.actor != account.user.ID {
			t.Fatalf("%s %s did not pass authenticated actor to service", ep.method, ep.path)
		}
		otherRole := model.RoleTeacher
		if ep.role == model.RoleTeacher {
			otherRole = model.RoleAdmin
		}
		before = fake.calls
		if response := call(ep, otherRole, true); response.Code != http.StatusForbidden {
			t.Fatalf("%s %s as %s: got %d, want 403", ep.method, ep.path, otherRole, response.Code)
		}
		if fake.calls != before {
			t.Fatalf("forbidden role reached service for %s %s", ep.method, ep.path)
		}
		if ep.role != model.RoleStudent {
			if response := call(ep, model.RoleStudent, true); response.Code != http.StatusForbidden {
				t.Fatalf("%s %s as student: got %d, want 403", ep.method, ep.path, response.Code)
			}
		}
		if response := call(ep, ep.role, false); response.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s without token: got %d, want 401", ep.method, ep.path, response.Code)
		}
	}
}
