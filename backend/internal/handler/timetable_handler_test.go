package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type timetableHandlerFake struct {
	actor, id uuid.UUID
	operation string
	input     service.TimetableInput
	patch     service.TimetablePatch
	filter    model.TimetableFilter
	entries   []model.TimetableEntryDetails
	err       error
	calls     int
}

func (f *timetableHandlerFake) record(op string, actor uuid.UUID) {
	f.operation, f.actor = op, actor
	f.calls++
}
func (f *timetableHandlerFake) Create(_ context.Context, actor uuid.UUID, input service.TimetableInput) (*model.TimetableEntry, error) {
	f.record("create", actor)
	f.input = input
	return &model.TimetableEntry{ID: f.id}, f.err
}
func (f *timetableHandlerFake) GetByID(_ context.Context, actor, id uuid.UUID) (*model.TimetableEntryDetails, error) {
	f.record("get", actor)
	f.id = id
	return &model.TimetableEntryDetails{TimetableEntry: model.TimetableEntry{ID: id}}, f.err
}
func (f *timetableHandlerFake) List(_ context.Context, actor uuid.UUID, filter model.TimetableFilter) ([]model.TimetableEntryDetails, error) {
	f.record("list", actor)
	f.filter = filter
	return f.entries, f.err
}
func (f *timetableHandlerFake) Update(_ context.Context, actor, id uuid.UUID, patch service.TimetablePatch) (*model.TimetableEntry, error) {
	f.record("update", actor)
	f.id, f.patch = id, patch
	return &model.TimetableEntry{ID: id}, f.err
}
func (f *timetableHandlerFake) Delete(_ context.Context, actor, id uuid.UUID) error {
	f.record("delete", actor)
	f.id = id
	return f.err
}
func (f *timetableHandlerFake) TeacherWeek(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("week", actor)
	return f.entries, f.err
}
func (f *timetableHandlerFake) TeacherToday(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("today", actor)
	return f.entries, f.err
}

func (f *timetableHandlerFake) StudentWeek(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("student-week", actor)
	return f.entries, f.err
}

func (f *timetableHandlerFake) StudentToday(_ context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	f.record("student-today", actor)
	return f.entries, f.err
}

func timetableHandlerRequest(method, body string, actor uuid.UUID) *http.Request {
	r := httptest.NewRequest(method, "/", strings.NewReader(body))
	return r.WithContext(context.WithValue(r.Context(), middleware.UserIDKey, actor.String()))
}

func TestTimetableHandlerCRUD(t *testing.T) {
	actor, id := uuid.New(), uuid.New()
	f := &timetableHandlerFake{id: id}
	h := NewTimetableHandler(f)
	input := service.TimetableInput{AcademicSessionID: uuid.New(), TermID: uuid.New(),
		ClassID: uuid.New(), SubjectID: uuid.New(), TeacherID: uuid.New(),
		DayOfWeek: model.TimetableMonday, StartTime: "08:00", EndTime: "09:00"}
	body, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	h.Create(w, timetableHandlerRequest(http.MethodPost, string(body), actor))
	if w.Code != http.StatusCreated || f.input != input || f.actor != actor {
		t.Fatalf("create: status=%d input=%+v actor=%v", w.Code, f.input, f.actor)
	}
	var created model.TimetableEntry
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil || created.ID != id {
		t.Fatalf("create response: %s", w.Body)
	}
	for _, tc := range []struct {
		op, method, body string
		fn               http.HandlerFunc
		status           int
	}{
		{"get", http.MethodGet, "", h.GetByID, http.StatusOK},
		{"update", http.MethodPatch, `{"end_time":"09:30"}`, h.Update, http.StatusOK},
		{"delete", http.MethodDelete, "", h.Delete, http.StatusNoContent},
	} {
		r := timetableHandlerRequest(tc.method, tc.body, actor)
		r.SetPathValue("id", id.String())
		w := httptest.NewRecorder()
		tc.fn(w, r)
		if w.Code != tc.status || f.operation != tc.op || f.actor != actor || f.id != id {
			t.Fatalf("%s: status=%d body=%s", tc.op, w.Code, w.Body)
		}
		if tc.op == "delete" && w.Body.Len() != 0 {
			t.Fatal("DELETE 204 must have no body")
		}
	}
	if f.patch.EndTime == nil || *f.patch.EndTime != "09:30" || f.patch.StartTime != nil || f.patch.TeacherID != nil {
		t.Fatalf("PATCH omitted fields were changed: %+v", f.patch)
	}
}

func TestTimetableHandlerRejectsInvalidBodies(t *testing.T) {
	for _, body := range []string{
		`null`, `[]`, ``, `{`, `{} {}`, `{"unknown":true}`, `{"teacher_id":"invalid"}`,
		`{"start_time":null}`, `{"day_of_week":"MONDAY"}`, `{"day_of_week":1.5}`,
		`{"start_time":"` + strings.Repeat("x", 1<<20) + `"}`,
	} {
		for _, operation := range []string{"create", "update"} {
			f := &timetableHandlerFake{}
			h := NewTimetableHandler(f)
			r := timetableHandlerRequest(http.MethodPost, body, uuid.New())
			r.SetPathValue("id", uuid.NewString())
			w := httptest.NewRecorder()
			if operation == "create" {
				h.Create(w, r)
			} else {
				h.Update(w, r)
			}
			if w.Code != http.StatusBadRequest || f.calls != 0 {
				t.Fatalf("%s accepted invalid body (length %d): %d %s", operation, len(body), w.Code, w.Body)
			}
		}
	}
}

func TestTimetableHandlerRequiresAuthenticatedIdentity(t *testing.T) {
	f := &timetableHandlerFake{}
	h := NewTimetableHandler(f)
	for _, fn := range []http.HandlerFunc{h.Create, h.GetByID, h.List, h.Update, h.Delete, h.TeacherWeek, h.TeacherToday} {
		for _, identity := range []any{nil, "invalid", uuid.Nil.String(), uuid.New()} {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			if identity != nil {
				r = r.WithContext(context.WithValue(r.Context(), middleware.UserIDKey, identity))
			}
			w := httptest.NewRecorder()
			fn(w, r)
			if w.Code != http.StatusUnauthorized || f.calls != 0 {
				t.Fatalf("invalid identity accepted: %d %s", w.Code, w.Body)
			}
		}
	}
}

func TestTimetableHandlerInvalidEntryIDs(t *testing.T) {
	f := &timetableHandlerFake{}
	h := NewTimetableHandler(f)
	for _, fn := range []http.HandlerFunc{h.GetByID, h.Update, h.Delete} {
		for _, id := range []string{"", "invalid", uuid.Nil.String()} {
			r := timetableHandlerRequest(http.MethodGet, `{}`, uuid.New())
			r.SetPathValue("id", id)
			w := httptest.NewRecorder()
			fn(w, r)
			if w.Code != http.StatusBadRequest || f.calls != 0 {
				t.Fatalf("invalid entry id: %d %s", w.Code, w.Body)
			}
		}
	}
}

func TestTimetableHandlerAdminFilters(t *testing.T) {
	actor, session, term, class := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	f := &timetableHandlerFake{}
	h := NewTimetableHandler(f)
	r := timetableHandlerRequest(http.MethodGet, "", actor)
	r.URL.RawQuery = "academic_session_id=" + session.String() + "&term_id=" + term.String() + "&class_id=" + class.String()
	w := httptest.NewRecorder()
	h.List(w, r)
	if w.Code != http.StatusOK || f.actor != actor || f.filter != (model.TimetableFilter{AcademicSessionID: session, TermID: term, ClassID: class}) {
		t.Fatalf("filters: %d %+v", w.Code, f.filter)
	}
	if strings.TrimSpace(w.Body.String()) != `{"timetable":[]}` {
		t.Fatalf("empty response: %s", w.Body)
	}
	for _, query := range []string{"term_id=", "term_id=invalid", "class_id=" + uuid.Nil.String(),
		"term_id=" + term.String() + "&term_id=" + term.String(), "teacher_id=" + actor.String(), "term_id=%zz", "class_id=x;y"} {
		before := f.calls
		r := timetableHandlerRequest(http.MethodGet, "", actor)
		r.URL.RawQuery = query
		w := httptest.NewRecorder()
		h.List(w, r)
		if w.Code != http.StatusBadRequest || f.calls != before {
			t.Fatalf("invalid query %q: %d %s", query, w.Code, w.Body)
		}
	}
}

func TestTimetableHandlerStudentWeek(t *testing.T) {
	actor := uuid.New()
	f := &timetableHandlerFake{}
	h := NewTimetableHandler(f)

	w := httptest.NewRecorder()
	h.StudentWeek(w, timetableHandlerRequest(http.MethodGet, "", actor))
	if w.Code != http.StatusOK || f.actor != actor ||
		f.operation != "student-week" || f.calls != 1 {
		t.Fatalf("unexpected weekly response: %d %s", w.Code, w.Body)
	}
	if strings.TrimSpace(w.Body.String()) != `{"timetable":[]}` {
		t.Fatalf("unexpected empty response: %s", w.Body)
	}

	for _, query := range []string{
		"class_id=" + uuid.NewString(),
		"term_id=" + uuid.NewString(),
		"academic_session_id=" + uuid.NewString(),
		"student_id=" + uuid.NewString(),
		"week=2",
	} {
		r := timetableHandlerRequest(http.MethodGet, "", actor)
		r.URL.RawQuery = query
		w := httptest.NewRecorder()
		h.StudentWeek(w, r)
		if w.Code != http.StatusBadRequest || f.calls != 1 {
			t.Fatalf("selector %q reached service: %d", query, w.Code)
		}
	}

	w = httptest.NewRecorder()
	h.StudentWeek(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Code != http.StatusUnauthorized || f.calls != 1 {
		t.Fatalf("missing identity reached service: %d", w.Code)
	}
}

func TestTimetableHandlerTeacherSchedules(t *testing.T) {
	actor := uuid.New()
	f := &timetableHandlerFake{entries: []model.TimetableEntryDetails{{
		TimetableEntry: model.TimetableEntry{ID: uuid.New(), TeacherID: actor, DayOfWeek: 1, StartTime: "08:00:00", EndTime: "09:00:00"},
		ClassName:      "JSS 1A", SubjectName: "Mathematics", AcademicSessionName: "2026/2027", TermName: model.FirstTerm, Status: model.LessonOngoing,
	}}}
	h := NewTimetableHandler(f)
	for _, tc := range []struct {
		op string
		fn http.HandlerFunc
	}{{"week", h.TeacherWeek}, {"today", h.TeacherToday}} {
		w := httptest.NewRecorder()
		tc.fn(w, timetableHandlerRequest(http.MethodGet, "", actor))
		if w.Code != http.StatusOK || f.actor != actor || f.operation != tc.op {
			t.Fatalf("%s: %d %s", tc.op, w.Code, w.Body)
		}
		var response struct {
			Timetable []model.TimetableEntryDetails `json:"timetable"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || len(response.Timetable) != 1 || response.Timetable[0].ClassName != "JSS 1A" || response.Timetable[0].Status != model.LessonOngoing {
			t.Fatalf("dashboard response: %s", w.Body)
		}
		for _, query := range []string{"teacher_id=" + uuid.NewString(), "term_id=" + uuid.NewString()} {
			before := f.calls
			r := timetableHandlerRequest(http.MethodGet, "", actor)
			r.URL.RawQuery = query
			w := httptest.NewRecorder()
			tc.fn(w, r)
			if w.Code != http.StatusBadRequest || f.calls != before {
				t.Fatal("teacher selectors reached the service")
			}
		}
	}
}

func TestTimetableHandlerServiceErrors(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
	}{
		{service.ErrInvalidInput, http.StatusBadRequest},
		{service.ErrAuthentication, http.StatusUnauthorized},
		{service.ErrResourceForbidden, http.StatusForbidden},
		{service.ErrInactiveAccount, http.StatusForbidden},
		{service.ErrNotFound, http.StatusNotFound},
		{service.ErrConflict, http.StatusConflict},
		{errors.New("private database diagnostics"), http.StatusInternalServerError},
	} {
		f := &timetableHandlerFake{err: tc.err}
		h := NewTimetableHandler(f)
		for _, fn := range []http.HandlerFunc{h.Create, h.GetByID, h.List, h.Update, h.Delete, h.TeacherWeek, h.TeacherToday} {
			r := timetableHandlerRequest(http.MethodPost, `{}`, uuid.New())
			r.SetPathValue("id", uuid.NewString())
			w := httptest.NewRecorder()
			fn(w, r)
			if w.Code != tc.status || w.Header().Get("Content-Type") != "application/json" {
				t.Fatalf("%v: %d %s", tc.err, w.Code, w.Body)
			}
			if strings.Contains(w.Body.String(), "private database") {
				t.Fatal("storage diagnostics exposed")
			}
			var response struct {
				Error string `json:"error"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || response.Error == "" {
				t.Fatalf("invalid error response: %s", w.Body)
			}
		}
	}
}
