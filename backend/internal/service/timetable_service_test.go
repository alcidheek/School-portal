package service

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
)

// Only transaction lifetime is simulated here. PostgreSQL constraints are tested
// separately; this store never pretends to implement overlap enforcement.
type timetableTestConnector struct{}
type timetableTestDriver struct{}
type timetableTestConn struct{}
type timetableTestTx struct{}

func (timetableTestConnector) Connect(context.Context) (driver.Conn, error) {
	return timetableTestConn{}, nil
}
func (timetableTestConnector) Driver() driver.Driver         { return timetableTestDriver{} }
func (timetableTestDriver) Open(string) (driver.Conn, error) { return timetableTestConn{}, nil }
func (timetableTestConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected SQL")
}
func (timetableTestConn) Close() error              { return nil }
func (timetableTestConn) Begin() (driver.Tx, error) { return timetableTestTx{}, nil }
func (timetableTestTx) Commit() error               { return nil }
func (timetableTestTx) Rollback() error             { return nil }

type timetableFixture struct {
	db                                              *sql.DB
	admin, teacher, otherTeacher, student           uuid.UUID
	input                                           TimetableInput
	users                                           map[uuid.UUID]*model.User
	entries                                         map[uuid.UUID]model.TimetableEntryDetails
	session                                         model.AcademicSession
	term                                            model.Term
	classMissing, subjectMissing, offered, assigned bool
	writeErr, readErr, offeringErr                  error
	writes, scheduleCalls                           int
	filter                                          model.TimetableFilter
	window                                          model.TimetableTimeWindow
	queriedTeacher                                  uuid.UUID
	queriedStudent                                  uuid.UUID
	queriedDay                                      model.TimetableWeekday
	schedule                                        []model.TimetableEntryDetails
}

type timetableTestSessions struct{ f *timetableFixture }
type timetableTestTerms struct{ f *timetableFixture }
type timetableTestClasses struct{ f *timetableFixture }
type timetableTestSubjects struct{ f *timetableFixture }

func newTimetableFixture(t *testing.T) (*TimetableService, *timetableFixture) {
	t.Helper()
	f := &timetableFixture{
		db: sql.OpenDB(timetableTestConnector{}), admin: uuid.New(), teacher: uuid.New(),
		otherTeacher: uuid.New(), student: uuid.New(), offered: true, assigned: true,
		entries: make(map[uuid.UUID]model.TimetableEntryDetails),
	}
	t.Cleanup(func() { f.db.Close() })
	f.input = TimetableInput{AcademicSessionID: uuid.New(), TermID: uuid.New(),
		ClassID: uuid.New(), SubjectID: uuid.New(), TeacherID: f.teacher,
		DayOfWeek: model.TimetableMonday, StartTime: "08:00", EndTime: "09:00"}
	f.session = model.AcademicSession{ID: f.input.AcademicSessionID, IsActive: true}
	f.term = model.Term{ID: f.input.TermID, AcademicSessionID: f.session.ID, IsActive: true}
	f.users = map[uuid.UUID]*model.User{
		f.admin:        {ID: f.admin, Role: model.RoleAdmin, IsActive: true},
		f.teacher:      {ID: f.teacher, Role: model.RoleTeacher, IsActive: true},
		f.otherTeacher: {ID: f.otherTeacher, Role: model.RoleTeacher, IsActive: true},
		f.student:      {ID: f.student, Role: model.RoleStudent, IsActive: true},
	}
	s, err := NewTimetableService(f, f, timetableTestSessions{f}, timetableTestTerms{f},
		timetableTestClasses{f}, timetableTestSubjects{f}, f, f)
	if err != nil {
		t.Fatal(err)
	}
	return s, f
}

func (f *timetableFixture) GetUserByID(_ context.Context, id uuid.UUID) (*model.User, error) {
	u, ok := f.users[id]
	if !ok {
		return nil, sql.ErrNoRows
	}
	return u, nil
}
func (s timetableTestSessions) GetByID(_ context.Context, id uuid.UUID) (*model.AcademicSession, error) {
	if id != s.f.session.ID {
		return nil, sql.ErrNoRows
	}
	return &s.f.session, nil
}
func (s timetableTestSessions) List(context.Context) ([]model.AcademicSession, error) {
	return []model.AcademicSession{s.f.session}, nil
}
func (s timetableTestTerms) GetByID(_ context.Context, id uuid.UUID) (*model.Term, error) {
	if id != s.f.term.ID {
		return nil, sql.ErrNoRows
	}
	return &s.f.term, nil
}
func (s timetableTestTerms) GetActiveBySessionID(_ context.Context, id uuid.UUID) (*model.Term, error) {
	if id != s.f.session.ID || !s.f.term.IsActive {
		return nil, sql.ErrNoRows
	}
	return &s.f.term, nil
}
func (s timetableTestClasses) GetByID(_ context.Context, id uuid.UUID) (*model.Class, error) {
	if s.f.classMissing || id != s.f.input.ClassID {
		return nil, sql.ErrNoRows
	}
	return &model.Class{ID: id}, nil
}
func (s timetableTestSubjects) GetByID(_ context.Context, id uuid.UUID) (*model.Subject, error) {
	if s.f.subjectMissing || id != s.f.input.SubjectID {
		return nil, sql.ErrNoRows
	}
	return &model.Subject{ID: id}, nil
}
func (f *timetableFixture) BeginWorkflow(ctx context.Context) (*sql.Tx, error) {
	return f.db.BeginTx(ctx, nil)
}
func (f *timetableFixture) Offerings(_ context.Context, _ *sql.Tx, p model.ResultPeriod) ([]model.EntityReference, error) {
	if f.offeringErr != nil {
		return nil, f.offeringErr
	}
	if p.ClassID != f.input.ClassID || p.AcademicSessionID != f.session.ID || p.TermID != f.term.ID {
		return nil, errors.New("offering lookup used the wrong academic context")
	}
	if !f.offered {
		return []model.EntityReference{}, nil
	}
	return []model.EntityReference{{ID: f.input.SubjectID}}, nil
}
func (f *timetableFixture) CanTeachSubjectInClass(_ context.Context, teacher, subject, class, session uuid.UUID, terms ...uuid.UUID) (bool, error) {
	return f.assigned && teacher == f.teacher && subject == f.input.SubjectID &&
		class == f.input.ClassID && session == f.session.ID && len(terms) == 1 && terms[0] == f.term.ID, nil
}
func (f *timetableFixture) Create(_ context.Context, e *model.TimetableEntry) error {
	f.writes++
	if f.writeErr != nil {
		return f.writeErr
	}
	e.CreatedAt = time.Now()
	e.UpdatedAt = e.CreatedAt
	f.entries[e.ID] = model.TimetableEntryDetails{TimetableEntry: *e}
	return nil
}
func (f *timetableFixture) GetByID(_ context.Context, id uuid.UUID) (*model.TimetableEntryDetails, error) {
	if f.readErr != nil {
		return nil, f.readErr
	}
	e, ok := f.entries[id]
	if !ok {
		return nil, sql.ErrNoRows
	}
	return &e, nil
}
func (f *timetableFixture) Update(_ context.Context, e *model.TimetableEntry) error {
	f.writes++
	if f.writeErr != nil {
		return f.writeErr
	}
	f.entries[e.ID] = model.TimetableEntryDetails{TimetableEntry: *e}
	return nil
}
func (f *timetableFixture) Delete(_ context.Context, id uuid.UUID) error {
	f.writes++
	if f.writeErr != nil {
		return f.writeErr
	}
	if _, ok := f.entries[id]; !ok {
		return sql.ErrNoRows
	}
	delete(f.entries, id)
	return nil
}
func (f *timetableFixture) List(_ context.Context, filter model.TimetableFilter) ([]model.TimetableEntryDetails, error) {
	f.filter = filter
	return []model.TimetableEntryDetails{}, f.readErr
}
func (f *timetableFixture) CurrentTeacherSchedule(_ context.Context, teacher uuid.UUID, day model.TimetableWeekday) ([]model.TimetableEntryDetails, error) {
	f.scheduleCalls++
	f.queriedTeacher, f.queriedDay = teacher, day
	return append([]model.TimetableEntryDetails{}, f.schedule...), f.readErr
}

func (f *timetableFixture) CurrentStudentSchedule(_ context.Context, student uuid.UUID, day model.TimetableWeekday) ([]model.TimetableEntryDetails, error) {
	f.scheduleCalls++
	f.queriedStudent, f.queriedDay = student, day
	return append([]model.TimetableEntryDetails{}, f.schedule...), f.readErr
}
func (f *timetableFixture) Upcoming(_ context.Context, window model.TimetableTimeWindow) ([]model.TimetableEntryDetails, error) {
	f.window = window
	return []model.TimetableEntryDetails{}, f.readErr
}

func TestTimetableServiceCRUD(t *testing.T) {
	s, f := newTimetableFixture(t)
	ctx := context.Background()
	e, err := s.Create(ctx, f.admin, f.input)
	if err != nil {
		t.Fatal(err)
	}
	if e.ID == uuid.Nil || e.StartTime != "08:00:00" || e.EndTime != "09:00:00" || e.CreatedAt.IsZero() {
		t.Fatalf("invalid created entry: %+v", e)
	}
	if got, err := s.GetByID(ctx, f.admin, e.ID); err != nil || got.ID != e.ID {
		t.Fatalf("get: %v, %v", got, err)
	}
	end := "09:30"
	updated, err := s.Update(ctx, f.admin, e.ID, TimetablePatch{EndTime: &end})
	if err != nil {
		t.Fatal(err)
	}
	if updated.EndTime != "09:30:00" || updated.StartTime != e.StartTime || updated.TeacherID != e.TeacherID || updated.CreatedAt != e.CreatedAt {
		t.Fatalf("partial update lost existing fields: %+v", updated)
	}
	if _, err := s.Update(ctx, f.admin, e.ID, TimetablePatch{}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("empty patch: %v", err)
	}
	zero := uuid.Nil
	if _, err := s.Update(ctx, f.admin, e.ID, TimetablePatch{ClassID: &zero}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("zero class patch: %v", err)
	}
	if err := s.Delete(ctx, f.admin, e.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetByID(ctx, f.admin, e.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get deleted: %v", err)
	}
	if err := s.Delete(ctx, f.admin, e.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete missing: %v", err)
	}
}

func TestTimetableServiceRejectsInvalidCreation(t *testing.T) {
	cases := []struct {
		name   string
		change func(*timetableFixture, *TimetableInput)
		want   error
	}{
		{"missing session", func(_ *timetableFixture, i *TimetableInput) { i.AcademicSessionID = uuid.Nil }, ErrInvalidInput},
		{"missing term", func(_ *timetableFixture, i *TimetableInput) { i.TermID = uuid.Nil }, ErrInvalidInput},
		{"missing class", func(_ *timetableFixture, i *TimetableInput) { i.ClassID = uuid.Nil }, ErrInvalidInput},
		{"missing subject", func(_ *timetableFixture, i *TimetableInput) { i.SubjectID = uuid.Nil }, ErrInvalidInput},
		{"missing teacher", func(_ *timetableFixture, i *TimetableInput) { i.TeacherID = uuid.Nil }, ErrInvalidInput},
		{"Sunday", func(_ *timetableFixture, i *TimetableInput) { i.DayOfWeek = 0 }, ErrInvalidInput},
		{"Saturday", func(_ *timetableFixture, i *TimetableInput) { i.DayOfWeek = 6 }, ErrInvalidInput},
		{"negative weekday", func(_ *timetableFixture, i *TimetableInput) { i.DayOfWeek = -1 }, ErrInvalidInput},
		{"malformed start", func(_ *timetableFixture, i *TimetableInput) { i.StartTime = "8:00" }, ErrInvalidInput},
		{"out of range end", func(_ *timetableFixture, i *TimetableInput) { i.EndTime = "24:00" }, ErrInvalidInput},
		{"fractional time", func(_ *timetableFixture, i *TimetableInput) { i.StartTime = "08:00:00.1" }, ErrInvalidInput},
		{"equal times", func(_ *timetableFixture, i *TimetableInput) { i.EndTime = i.StartTime }, ErrInvalidInput},
		{"reversed times", func(_ *timetableFixture, i *TimetableInput) { i.EndTime = "07:00" }, ErrInvalidInput},
		{"unknown session", func(_ *timetableFixture, i *TimetableInput) { i.AcademicSessionID = uuid.New() }, ErrNotFound},
		{"unknown term", func(_ *timetableFixture, i *TimetableInput) { i.TermID = uuid.New() }, ErrNotFound},
		{"term session mismatch", func(f *timetableFixture, _ *TimetableInput) { f.term.AcademicSessionID = uuid.New() }, ErrInvalidInput},
		{"missing class record", func(f *timetableFixture, _ *TimetableInput) { f.classMissing = true }, ErrNotFound},
		{"missing subject record", func(f *timetableFixture, _ *TimetableInput) { f.subjectMissing = true }, ErrNotFound},
		{"missing teacher record", func(_ *timetableFixture, i *TimetableInput) { i.TeacherID = uuid.New() }, ErrNotFound},
		{"inactive teacher", func(f *timetableFixture, _ *TimetableInput) { f.users[f.teacher].IsActive = false }, ErrInvalidInput},
		{"student as teacher", func(f *timetableFixture, i *TimetableInput) { i.TeacherID = f.student }, ErrInvalidInput},
		{"invalid offering", func(f *timetableFixture, _ *TimetableInput) { f.offered = false }, ErrInvalidInput},
		{"invalid assignment", func(f *timetableFixture, _ *TimetableInput) { f.assigned = false }, ErrInvalidInput},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s, f := newTimetableFixture(t)
			input := f.input
			tc.change(f, &input)
			_, err := s.Create(context.Background(), f.admin, input)
			if !errors.Is(err, tc.want) || f.writes != 0 {
				t.Fatalf("error=%v writes=%d; want %v without writes", err, f.writes, tc.want)
			}
		})
	}
}

func TestTimetableServiceAuthorization(t *testing.T) {
	for _, name := range []string{"anonymous", "missing account", "teacher", "student", "inactive admin"} {
		t.Run(name, func(t *testing.T) {
			s, f := newTimetableFixture(t)
			actor, want := f.teacher, ErrResourceForbidden
			switch name {
			case "anonymous":
				actor, want = uuid.Nil, ErrAuthentication
			case "missing account":
				actor, want = uuid.New(), ErrAuthentication
			case "student":
				actor = f.student
			case "inactive admin":
				actor, want = f.admin, ErrInactiveAccount
				f.users[f.admin].IsActive = false
			}
			ctx, id := context.Background(), uuid.New()
			_, createErr := s.Create(ctx, actor, f.input)
			_, getErr := s.GetByID(ctx, actor, id)
			_, listErr := s.List(ctx, actor, model.TimetableFilter{})
			_, updateErr := s.Update(ctx, actor, id, TimetablePatch{})
			deleteErr := s.Delete(ctx, actor, id)
			for _, err := range []error{createErr, getErr, listErr, updateErr, deleteErr} {
				if !errors.Is(err, want) {
					t.Fatalf("want %v, got %v", want, err)
				}
			}
			if f.writes != 0 {
				t.Fatal("unauthorized write")
			}
		})
	}
}

func TestTimetableServiceConflictAndStorageErrors(t *testing.T) {
	for _, tc := range []struct{ storage, want error }{
		{repository.ErrTimetableOverlap, ErrConflict},
		{repository.ErrTimetableAssignment, ErrInvalidInput},
		{repository.ErrTimetableOffering, ErrInvalidInput},
		{repository.ErrTermSessionMismatch, ErrInvalidInput},
		{repository.ErrTimetableInactiveTeacher, ErrInvalidInput},
		{repository.ErrTimetableInvalidReference, ErrNotFound},
	} {
		t.Run(tc.storage.Error(), func(t *testing.T) {
			s, f := newTimetableFixture(t)
			e, err := s.Create(context.Background(), f.admin, f.input)
			if err != nil {
				t.Fatal(err)
			}
			f.writeErr = tc.storage
			if _, err := s.Create(context.Background(), f.admin, f.input); !errors.Is(err, tc.want) {
				t.Fatalf("create: %v", err)
			}
			end := "09:30"
			if _, err := s.Update(context.Background(), f.admin, e.ID, TimetablePatch{EndTime: &end}); !errors.Is(err, tc.want) {
				t.Fatalf("update: %v", err)
			}
		})
	}
	s, f := newTimetableFixture(t)
	f.offeringErr = errors.New("storage unavailable")
	if _, err := s.Create(context.Background(), f.admin, f.input); !errors.Is(err, f.offeringErr) || f.writes != 0 {
		t.Fatalf("offering failure: %v", err)
	}
}

func TestTimetableServiceAcademicFilters(t *testing.T) {
	for _, name := range []string{"defaults", "explicit term", "explicit period", "no active session", "no active term", "mismatch"} {
		t.Run(name, func(t *testing.T) {
			s, f := newTimetableFixture(t)
			filter, want := model.TimetableFilter{ClassID: f.input.ClassID}, error(nil)
			switch name {
			case "explicit term":
				filter.TermID = f.term.ID
				f.session.IsActive = false
				f.term.IsActive = false
			case "explicit period":
				filter.TermID = f.term.ID
				filter.AcademicSessionID = f.session.ID
			case "no active session":
				f.session.IsActive = false
				want = ErrNotFound
			case "no active term":
				f.term.IsActive = false
				want = ErrNotFound
			case "mismatch":
				filter.TermID = f.term.ID
				filter.AcademicSessionID = f.session.ID
				f.term.AcademicSessionID = uuid.New()
				want = ErrInvalidInput
			}
			_, err := s.List(context.Background(), f.admin, filter)
			if !errors.Is(err, want) {
				t.Fatalf("want %v, got %v", want, err)
			}
			if want == nil && (f.filter.TermID != f.term.ID || f.filter.AcademicSessionID != f.session.ID || f.filter.ClassID != f.input.ClassID) {
				t.Fatalf("incorrect academic filter: %+v", f.filter)
			}
		})
	}
}

func TestTimetableServiceTeacherIdentity(t *testing.T) {
	s, f := newTimetableFixture(t)
	for _, actor := range []uuid.UUID{f.teacher, f.otherTeacher} {
		if _, err := s.TeacherWeek(context.Background(), actor); err != nil {
			t.Fatal(err)
		}
		if f.queriedTeacher != actor || f.queriedDay != 0 {
			t.Fatal("teacher schedule queried another identity")
		}
	}
	for _, actor := range []uuid.UUID{f.admin, f.student, uuid.Nil} {
		before := f.scheduleCalls
		if _, err := s.TeacherWeek(context.Background(), actor); err == nil {
			t.Fatal("unauthorized weekly access")
		}
		if _, err := s.TeacherToday(context.Background(), actor); err == nil {
			t.Fatal("unauthorized today access")
		}
		if f.scheduleCalls != before {
			t.Fatal("unauthorized schedule query")
		}
	}
	f.users[f.teacher].IsActive = false
	if _, err := s.TeacherWeek(context.Background(), f.teacher); !errors.Is(err, ErrInactiveAccount) {
		t.Fatalf("inactive teacher: %v", err)
	}
}

func TestTimetableServiceTodayLagosBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name, instant string
		day           model.TimetableWeekday
		status        model.LessonStatus
		weekend       bool
	}{
		{"before start", "2026-10-26T06:59:59.999Z", model.TimetableMonday, model.LessonUpcoming, false},
		{"exact start", "2026-10-26T07:00:00Z", model.TimetableMonday, model.LessonOngoing, false},
		{"before end", "2026-10-26T07:59:59.999Z", model.TimetableMonday, model.LessonOngoing, false},
		{"exact end", "2026-10-26T08:00:00Z", model.TimetableMonday, model.LessonCompleted, false},
		{"UTC Sunday Lagos Monday", "2026-10-25T23:30:00Z", model.TimetableMonday, model.LessonUpcoming, false},
		{"UTC Friday Lagos Saturday", "2026-10-30T23:30:00Z", 0, "", true},
		{"Sunday", "2026-11-01T12:00:00Z", 0, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, f := newTimetableFixture(t)
			instant, err := time.Parse(time.RFC3339Nano, tc.instant)
			if err != nil {
				t.Fatal(err)
			}
			s.now = func() time.Time { return instant }
			f.schedule = []model.TimetableEntryDetails{{TimetableEntry: model.TimetableEntry{
				TeacherID: f.teacher, StartTime: "08:00:00", EndTime: "09:00:00",
			}}}
			got, err := s.TeacherToday(context.Background(), f.teacher)
			if err != nil {
				t.Fatal(err)
			}
			if tc.weekend {
				if got == nil || len(got) != 0 || f.scheduleCalls != 0 {
					t.Fatal("weekend must return an empty schedule without querying lessons")
				}
				return
			}
			if len(got) != 1 || got[0].Status != tc.status || f.queriedDay != tc.day || f.queriedTeacher != f.teacher {
				t.Fatalf("unexpected schedule: %+v day=%v", got, f.queriedDay)
			}
			if f.schedule[0].Status != "" || f.writes != 0 {
				t.Fatal("calculated status was persisted")
			}
		})
	}
}

func TestTimetableServiceStudentWeek(t *testing.T) {
	s, f := newTimetableFixture(t)
	f.schedule = []model.TimetableEntryDetails{{}}

	got, err := s.StudentWeek(context.Background(), f.student)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || f.queriedStudent != f.student ||
		f.queriedDay != 0 || f.scheduleCalls != 1 {
		t.Fatalf("unexpected weekly student schedule: %+v", got)
	}

	for _, actor := range []uuid.UUID{uuid.Nil, f.admin, f.teacher} {
		if _, err := s.StudentWeek(context.Background(), actor); err == nil {
			t.Fatal("unauthorized actor accessed the student timetable")
		}
	}
	f.users[f.student].IsActive = false
	if _, err := s.StudentWeek(context.Background(), f.student); err == nil {
		t.Fatal("inactive student accessed the timetable")
	}
	if f.scheduleCalls != 1 || f.writes != 0 {
		t.Fatal("unauthorized request queried the timetable or data was modified")
	}

	f.users[f.student].IsActive = true
	f.readErr = errors.New("schedule unavailable")
	if _, err := s.StudentWeek(context.Background(), f.student); !errors.Is(err, f.readErr) {
		t.Fatalf("expected repository error, got %v", err)
	}
}

func TestTimetableServiceStudentToday(t *testing.T) {
	s, f := newTimetableFixture(t)
	instant, err := time.Parse(time.RFC3339, "2026-10-25T23:30:00Z")
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return instant }
	f.schedule = []model.TimetableEntryDetails{{}}

	got, err := s.StudentToday(context.Background(), f.student)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || f.queriedStudent != f.student ||
		f.queriedDay != model.TimetableMonday || f.scheduleCalls != 1 {
		t.Fatalf("unexpected student schedule: %+v", got)
	}

	if _, err := s.StudentToday(context.Background(), f.teacher); err == nil {
		t.Fatal("teacher must not access the student timetable")
	}
	if f.scheduleCalls != 1 {
		t.Fatal("unauthorized request queried the timetable")
	}

	instant, err = time.Parse(time.RFC3339, "2026-10-30T23:30:00Z")
	if err != nil {
		t.Fatal(err)
	}
	got, err = s.StudentToday(context.Background(), f.student)
	if err != nil || got == nil || len(got) != 0 || f.scheduleCalls != 1 {
		t.Fatalf("weekend must return an empty schedule: %v, %v", got, err)
	}
}

func TestTimetableServiceUpcomingWindow(t *testing.T) {
	s, f := newTimetableFixture(t)
	w := model.TimetableTimeWindow{AcademicSessionID: f.session.ID, TermID: f.term.ID,
		DayOfWeek: model.TimetableTuesday, StartTime: "08:00", EndTime: "08:15"}
	if _, err := s.UpcomingLessons(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	if f.window.StartTime != "08:00:00" || f.window.EndTime != "08:15:00" || f.window.TermID != w.TermID || f.window.DayOfWeek != w.DayOfWeek {
		t.Fatalf("window: %+v", f.window)
	}
	for _, bad := range []model.TimetableTimeWindow{
		{AcademicSessionID: w.AcademicSessionID, TermID: w.TermID, DayOfWeek: 6, StartTime: "08:00", EndTime: "08:15"},
		{AcademicSessionID: w.AcademicSessionID, TermID: w.TermID, DayOfWeek: 1, StartTime: "09:00", EndTime: "08:15"},
		{AcademicSessionID: w.AcademicSessionID, TermID: w.TermID, DayOfWeek: 1, StartTime: "bad", EndTime: "08:15"},
		{AcademicSessionID: w.AcademicSessionID, DayOfWeek: 1, StartTime: "08:00", EndTime: "08:15"},
	} {
		if _, err := s.UpcomingLessons(context.Background(), bad); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("invalid window: %v", err)
		}
	}
}
