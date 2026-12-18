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

type attendanceHistoryHandlerFake struct {
	teacherID, classID, sessionID, termID uuid.UUID
	gotClassID, gotSessionID, gotTermID   uuid.UUID
	history                               []model.AttendanceHistoryEntry
}

func (f *attendanceHistoryHandlerFake) GetUserByID(_ context.Context, id uuid.UUID) (*model.User, error) {
	return &model.User{ID: id, Role: model.RoleTeacher, IsActive: true}, nil
}
func (*attendanceHistoryHandlerFake) CreateBatch(context.Context, []model.Attendance) error {
	return nil
}
func (*attendanceHistoryHandlerFake) GetByClass(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, string) ([]model.Attendance, error) {
	return nil, nil
}
func (f *attendanceHistoryHandlerFake) GetHistoryByClass(_ context.Context, classID, sessionID, termID uuid.UUID) ([]model.AttendanceHistoryEntry, error) {
	f.gotClassID, f.gotSessionID, f.gotTermID = classID, sessionID, termID
	return f.history, nil
}
func (*attendanceHistoryHandlerFake) GetByStudent(context.Context, uuid.UUID, model.AttendanceFilter) ([]model.Attendance, error) {
	return nil, nil
}
func (*attendanceHistoryHandlerFake) GetForAdmin(context.Context, model.AttendanceFilter) ([]model.Attendance, error) {
	return nil, nil
}
func (*attendanceHistoryHandlerFake) GetStudentsByClass(context.Context, uuid.UUID, uuid.UUID, ...uuid.UUID) ([]model.User, error) {
	return nil, nil
}
func (*attendanceHistoryHandlerFake) AcademicSessionExists(context.Context, uuid.UUID) (bool, error) {
	return true, nil
}
func (f *attendanceHistoryHandlerFake) GetClassTeacher(_ context.Context, classID, sessionID uuid.UUID, termIDs ...uuid.UUID) (*model.ClassTeacherAssignmentDetails, error) {
	return &model.ClassTeacherAssignmentDetails{Teacher: model.TeacherContact{ID: f.teacherID}}, nil
}
func (*attendanceHistoryHandlerFake) GetTeacherClasses(context.Context, uuid.UUID, uuid.UUID, ...uuid.UUID) ([]model.EntityReference, error) {
	return nil, nil
}
func (f *attendanceHistoryHandlerFake) GetByID(_ context.Context, termID uuid.UUID) (*model.Term, error) {
	return &model.Term{ID: termID, AcademicSessionID: f.sessionID}, nil
}

func TestGetTeacherHistory(t *testing.T) {
	fake := &attendanceHistoryHandlerFake{
		teacherID: uuid.New(), classID: uuid.New(), sessionID: uuid.New(), termID: uuid.New(),
		history: []model.AttendanceHistoryEntry{{Date: "2026-10-12", Present: 18, Absent: 2}},
	}
	handler := NewAttendanceHandler(service.NewAttendanceService(fake, fake, fake, fake, fake))
	query := url.Values{
		"class_id":            {fake.classID.String()},
		"academic_session_id": {fake.sessionID.String()},
		"term_id":             {fake.termID.String()},
	}
	r := httptest.NewRequest("GET", "/api/v1/teacher/attendance/history?"+query.Encode(), nil)
	r = r.WithContext(context.WithValue(r.Context(), middleware.UserIDKey, fake.teacherID.String()))
	w := httptest.NewRecorder()
	handler.GetTeacherHistory(w, r)

	if w.Code != 200 {
		t.Fatalf("status %d, body %s", w.Code, w.Body)
	}
	if fake.gotClassID != fake.classID || fake.gotSessionID != fake.sessionID || fake.gotTermID != fake.termID {
		t.Fatalf("repository called with class/session/term %s/%s/%s", fake.gotClassID, fake.gotSessionID, fake.gotTermID)
	}
	var response struct {
		History []model.AttendanceHistoryEntry `json:"history"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if len(response.History) != 1 || response.History[0] != fake.history[0] {
		t.Fatalf("unexpected history response: %+v", response.History)
	}
}

func TestGetTeacherHistoryRejectsInvalidScope(t *testing.T) {
	fake := &attendanceHistoryHandlerFake{teacherID: uuid.New(), sessionID: uuid.New()}
	handler := NewAttendanceHandler(service.NewAttendanceService(fake, fake, fake, fake, fake))
	baseQuery := url.Values{
		"class_id":            {uuid.New().String()},
		"academic_session_id": {fake.sessionID.String()},
		"term_id":             {uuid.New().String()},
	}
	for name, extra := range map[string]string{
		"student filter": "student_id=" + uuid.NewString(),
		"date filter":    "date=2026-10-12",
	} {
		t.Run(name, func(t *testing.T) {
			query := baseQuery.Encode() + "&" + extra
			r := httptest.NewRequest("GET", "/api/v1/teacher/attendance/history?"+query, nil)
			r = r.WithContext(context.WithValue(r.Context(), middleware.UserIDKey, fake.teacherID.String()))
			w := httptest.NewRecorder()
			handler.GetTeacherHistory(w, r)
			if w.Code != 400 {
				t.Fatalf("status %d, want 400; body %s", w.Code, w.Body)
			}
		})
	}
}
