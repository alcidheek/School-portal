package routes

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/alcidheek/school-portal/internal/auth"
	"github.com/alcidheek/school-portal/internal/handler"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/notification"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type notificationRouteFake struct {
	owner, id, actor uuid.UUID
	calls            int
	limit            int
}

func (f *notificationRouteFake) List(_ context.Context, actor uuid.UUID, limit int) ([]model.Notification, error) {
	f.actor = actor
	f.calls++
	f.limit = limit
	if actor != f.owner {
		return nil, nil
	}
	return []model.Notification{{ID: f.id, RecipientID: f.owner}}, nil
}
func (f *notificationRouteFake) UnreadCount(_ context.Context, actor uuid.UUID) (int64, error) {
	f.actor = actor
	f.calls++
	return 1, nil
}
func (f *notificationRouteFake) MarkRead(_ context.Context, actor, id uuid.UUID) error {
	f.actor = actor
	f.calls++
	if actor != f.owner || id != f.id {
		return notification.ErrNotFound
	}
	return nil
}
func (f *notificationRouteFake) MarkAllRead(_ context.Context, actor uuid.UUID) (int64, error) {
	f.actor = actor
	f.calls++
	return 1, nil
}

func TestNotificationRoutesSecurityAndValidation(t *testing.T) {
	const secret = "notification-route-test"
	account := &mediaAuthDB{user: model.User{ID: uuid.New(), Role: model.RoleTeacher, IsActive: true}}
	db := sql.OpenDB(account)
	t.Cleanup(func() { db.Close() })
	users := handler.NewUserHandler(service.NewUserService(repository.NewUserRepository(db), secret))
	f := &notificationRouteFake{owner: account.user.ID, id: uuid.New()}
	router := SetupRoutesWithNotifications(users, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, handler.NewNotificationHandler(f), secret)
	endpoints := []struct {
		method, path string
		status       int
	}{
		{"GET", "/api/v1/teacher/notifications", 200},
		{"GET", "/api/v1/teacher/notifications/unread-count", 200},
		{"PATCH", "/api/v1/teacher/notifications/" + f.id.String() + "/read", 204},
		{"PATCH", "/api/v1/teacher/notifications/read-all", 200},
	}
	call := func(method, path, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, nil)
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	token := func() string {
		token, err := auth.GenerateToken(&account.user, secret)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	for _, ep := range endpoints {
		for _, role := range []model.Role{model.RoleStudent, model.RoleAdmin, model.RoleTeacher} {
			account.user.Role = role
			before := f.calls
			want := 403
			if role == model.RoleTeacher {
				want = ep.status
			}
			w := call(ep.method, ep.path, token())
			if w.Code != want {
				t.Fatalf("%s %s: %d %s", role, ep.path, w.Code, w.Body)
			}
			if want == 403 && f.calls != before {
				t.Fatal("forbidden service call")
			}
			if want != 403 && f.actor != account.user.ID {
				t.Fatal("wrong identity")
			}
		}
		for _, bad := range []string{"", "invalid"} {
			if w := call(ep.method, ep.path, bad); w.Code != 401 {
				t.Fatalf("unauthenticated: %d", w.Code)
			}
		}
		account.user.IsActive = false
		if w := call(ep.method, ep.path, token()); w.Code != 403 {
			t.Fatalf("inactive: %d", w.Code)
		}
		account.user.IsActive = true
	}
	for _, ep := range endpoints[1:] {
		before := f.calls
		w := call(ep.method, ep.path+"?recipient_id="+uuid.NewString(), token())
		if w.Code != 400 || f.calls != before {
			t.Fatalf("unsupported query: %d", w.Code)
		}
	}
	for _, query := range []string{"?limit=0", "?limit=101", "?limit=x", "?limit=", "?limit=2&limit=3", "?recipient_id=" + uuid.NewString(), "?teacher_id=" + uuid.NewString(), "?limit=%zz"} {
		before := f.calls
		w := call("GET", endpoints[0].path+query, token())
		if w.Code != 400 || f.calls != before {
			t.Fatalf("query %s: %d", query, w.Code)
		}
	}
	for _, id := range []string{"bad", uuid.Nil.String()} {
		if w := call("PATCH", "/api/v1/teacher/notifications/"+id+"/read", token()); w.Code != 400 {
			t.Fatalf("invalid id: %d", w.Code)
		}
	}
	w := call("GET", endpoints[0].path, token())
	if w.Code != 200 || f.limit != 20 {
		t.Fatal("default limit")
	}
	w = call("GET", endpoints[0].path+"?limit=100", token())
	if w.Code != 200 || f.limit != 100 {
		t.Fatal("max limit")
	}
	account.user.ID = uuid.New()
	w = call("GET", endpoints[0].path, token())
	var body struct {
		Notifications []model.Notification `json:"notifications"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body.Notifications == nil || len(body.Notifications) != 0 {
		t.Fatalf("empty list: %s", w.Body)
	}
	w = call("PATCH", endpoints[2].path, token())
	if w.Code != 404 {
		t.Fatalf("other owner: %d", w.Code)
	}
	w = call("PATCH", endpoints[3].path, token())
	if w.Code != 200 || f.actor != account.user.ID {
		t.Fatal("mark all identity")
	}
}
