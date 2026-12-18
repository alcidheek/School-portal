package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type studentAnnouncementHandlerFake struct {
	announcementService
	actor  uuid.UUID
	filter model.StudentAnnouncementFilter
	calls  int
	legacy bool
	err    error
}

func (f *studentAnnouncementHandlerFake) ListForStudent(
	_ context.Context, actor uuid.UUID,
) ([]model.StudentAnnouncement, error) {
	f.actor, f.calls, f.legacy = actor, f.calls+1, true
	return []model.StudentAnnouncement{}, f.err
}

func (f *studentAnnouncementHandlerFake) ListForStudentPage(
	_ context.Context, actor uuid.UUID, filter model.StudentAnnouncementFilter,
) (*model.StudentAnnouncementPage, error) {
	f.actor, f.filter, f.calls = actor, filter, f.calls+1
	return &model.StudentAnnouncementPage{
		Announcements: []model.StudentAnnouncement{},
		Page:          filter.Page,
		PageSize:      filter.PageSize,
	}, f.err
}

func studentAnnouncementRequest(query string, actor uuid.UUID) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.URL.RawQuery = query
	if actor != uuid.Nil {
		r = r.WithContext(context.WithValue(
			r.Context(), middleware.UserIDKey, actor.String(),
		))
	}
	return r
}

func TestAnnouncementHandlerStudentPage(t *testing.T) {
	actor := uuid.New()
	for _, tc := range []struct {
		query string
		want  model.StudentAnnouncementFilter
	}{
		{"page=1", model.StudentAnnouncementFilter{
			Status: "all", Page: 1, PageSize: 5,
		}},
		{"status=unread&search=school+fees&page=2&page_size=5",
			model.StudentAnnouncementFilter{
				Status: "unread", Search: "school fees", Page: 2, PageSize: 5,
			}},
		{"status=read", model.StudentAnnouncementFilter{
			Status: "read", Page: 1, PageSize: 5,
		}},
	} {
		f := &studentAnnouncementHandlerFake{}
		w := httptest.NewRecorder()
		NewAnnouncementHandler(f).ListForStudent(
			w, studentAnnouncementRequest(tc.query, actor),
		)
		if w.Code != http.StatusOK || f.calls != 1 ||
			f.actor != actor || f.filter != tc.want || f.legacy {
			t.Fatalf("query %q: status=%d fake=%+v", tc.query, w.Code, f)
		}
		var page model.StudentAnnouncementPage
		if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil ||
			page.Page != tc.want.Page || page.PageSize != tc.want.PageSize ||
			page.Announcements == nil {
			t.Fatalf("invalid page response: %s", w.Body)
		}
		if w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("student response must not be cached")
		}
	}
}

func TestAnnouncementHandlerStudentLegacyResponse(t *testing.T) {
	f := &studentAnnouncementHandlerFake{}
	w := httptest.NewRecorder()
	NewAnnouncementHandler(f).ListForStudent(
		w, studentAnnouncementRequest("", uuid.New()),
	)
	if w.Code != http.StatusOK || !f.legacy || f.calls != 1 {
		t.Fatalf("legacy feed failed: %d %s", w.Code, w.Body)
	}
	var response map[string]json.RawMessage
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil ||
		len(response) != 1 || string(response["announcements"]) != "[]" {
		t.Fatalf("legacy response changed: %s", w.Body)
	}
}

func TestAnnouncementHandlerRejectsStudentSelectors(t *testing.T) {
	for _, query := range []string{
		"student_id=" + uuid.NewString(),
		"class_id=" + uuid.NewString(),
		"recipient_id=" + uuid.NewString(),
		"status=", "status=draft", "status=read&status=unread",
		"page=0", "page=-1", "page=abc", "page=1000001",
		"page_size=0", "page_size=101", "page=1&page=2",
		"search=%zz", "search=a;b", "&",
	} {
		f := &studentAnnouncementHandlerFake{}
		w := httptest.NewRecorder()
		NewAnnouncementHandler(f).ListForStudent(
			w, studentAnnouncementRequest(query, uuid.New()),
		)
		if w.Code != http.StatusBadRequest || f.calls != 0 {
			t.Fatalf("query %q reached service: %d %s", query, w.Code, w.Body)
		}
	}
}

func TestAnnouncementHandlerStudentAuthenticationAndErrors(t *testing.T) {
	f := &studentAnnouncementHandlerFake{}
	h := NewAnnouncementHandler(f)
	w := httptest.NewRecorder()
	h.ListForStudent(w, studentAnnouncementRequest("page=1", uuid.Nil))
	if w.Code != http.StatusUnauthorized || f.calls != 0 {
		t.Fatal("missing identity reached service")
	}
	for _, tc := range []struct {
		err    error
		status int
	}{
		{service.ErrInvalidInput, http.StatusBadRequest},
		{service.ErrResourceForbidden, http.StatusForbidden},
	} {
		f.err = tc.err
		w := httptest.NewRecorder()
		h.ListForStudent(w, studentAnnouncementRequest("page=1", uuid.New()))
		if w.Code != tc.status {
			t.Fatalf("service error: got %d, want %d", w.Code, tc.status)
		}
	}
}
