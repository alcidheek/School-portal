package handler

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type studentAttendanceHandlerFake struct {
	*attendanceHistoryHandlerFake
	student, session, term uuid.UUID
	page                   int
	pageCalls, legacyCalls int
}

func (f *studentAttendanceHandlerFake) GetUserByID(
	_ context.Context, id uuid.UUID,
) (*model.User, error) {
	return &model.User{
		ID: id, Role: model.RoleStudent, IsActive: true,
	}, nil
}

func (f *studentAttendanceHandlerFake) GetStudentAttendancePage(
	_ context.Context,
	student, session, term uuid.UUID,
	page int,
) (*model.StudentAttendancePage, error) {
	f.pageCalls++
	f.student, f.session, f.term, f.page = student, session, term, page
	return &model.StudentAttendancePage{
		Attendance: []model.Attendance{},
		Page:       page,
		PageSize:   5,
	}, nil
}

func (f *studentAttendanceHandlerFake) GetByStudent(
	_ context.Context,
	student uuid.UUID,
	filter model.AttendanceFilter,
) ([]model.Attendance, error) {
	f.legacyCalls++
	f.student = student
	return []model.Attendance{}, nil
}

func TestStudentAttendanceHandlerResponse(t *testing.T) {
	for _, paginated := range []bool{false, true} {
		name := "dashboard response"
		if paginated {
			name = "paginated response"
		}
		t.Run(name, func(t *testing.T) {
			f := &studentAttendanceHandlerFake{
				attendanceHistoryHandlerFake: &attendanceHistoryHandlerFake{},
			}
			h := NewAttendanceHandler(
				service.NewAttendanceService(f, f, f, f, f),
			)
			student, session, term := uuid.New(), uuid.New(), uuid.New()
			query := url.Values{
				"academic_session_id": {session.String()},
				"term_id":             {term.String()},
			}
			if paginated {
				query.Set("page", "2")
			}
			r := httptest.NewRequest(
				"GET", "/api/v1/student/attendance?"+query.Encode(), nil,
			)
			r = r.WithContext(context.WithValue(
				r.Context(), middleware.UserIDKey, student.String(),
			))
			w := httptest.NewRecorder()
			h.GetStudent(w, r)

			if w.Code != 200 {
				t.Fatalf("status %d: %s", w.Code, w.Body)
			}
			var body map[string]json.RawMessage
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if string(body["attendance"]) != "[]" || f.student != student {
				t.Fatal("incorrect attendance array or authenticated identity")
			}
			if paginated {
				var result model.StudentAttendancePage
				if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
					t.Fatal(err)
				}
				if len(body) != 5 || result.Page != 2 ||
					result.PageSize != 5 || result.Total != 0 ||
					result.Summary.AttendanceRate != nil ||
					f.pageCalls != 1 || f.legacyCalls != 0 ||
					f.session != session || f.term != term || f.page != 2 {
					t.Fatalf("incorrect paginated response: %s", w.Body)
				}
				if w.Header().Get("Cache-Control") != "private, no-store" ||
					w.Header().Get("X-Content-Type-Options") != "nosniff" {
					t.Fatal("missing private response headers")
				}
			} else if len(body) != 1 ||
				f.legacyCalls != 1 || f.pageCalls != 0 {
				t.Fatalf("Dashboard response changed: %s", w.Body)
			}
		})
	}
}

func TestStudentAttendanceHandlerRejectsInvalidQueries(t *testing.T) {
	session, term := uuid.NewString(), uuid.NewString()
	base := "academic_session_id=" + session + "&term_id=" + term
	for _, query := range []string{
		base + "&page=",
		base + "&page=0",
		base + "&page=-1",
		base + "&page=1000001",
		base + "&page=abc",
		base + "&page=1&page=2",
		base + "&page=1&student_id=" + uuid.NewString(),
		base + "&page=1&class_id=" + uuid.NewString(),
		base + "&page=1&date=2026-02-02",
		base + "&page=1&unexpected=true",
		base + "&page=1&term_id=" + term,
		"page=1",
		"page=1&academic_session_id=" + session,
		"page=1&term_id=" + term,
		"page=1&academic_session_id=bad&term_id=" + term,
	} {
		t.Run(query, func(t *testing.T) {
			f := &studentAttendanceHandlerFake{
				attendanceHistoryHandlerFake: &attendanceHistoryHandlerFake{},
			}
			h := NewAttendanceHandler(
				service.NewAttendanceService(f, f, f, f, f),
			)
			r := httptest.NewRequest(
				"GET", "/api/v1/student/attendance?"+query, nil,
			)
			r = r.WithContext(context.WithValue(
				r.Context(), middleware.UserIDKey, uuid.NewString(),
			))
			w := httptest.NewRecorder()
			h.GetStudent(w, r)
			if w.Code != 400 || f.pageCalls != 0 || f.legacyCalls != 0 {
				t.Fatalf("invalid query reached attendance reads: %d %s", w.Code, w.Body)
			}
		})
	}
}

func TestStudentAttendanceHandlerRequiresIdentity(t *testing.T) {
	h := NewAttendanceHandler(nil)
	r := httptest.NewRequest("GET", "/api/v1/student/attendance?page=1", nil)
	w := httptest.NewRecorder()
	h.GetStudent(w, r)
	if w.Code != 401 {
		t.Fatalf("status %d, want 401", w.Code)
	}
}
