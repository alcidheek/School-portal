package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
	_ "time/tzdata" // Keep Africa/Lagos available on hosts without zoneinfo.

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
)

type timetableStore interface {
	Create(context.Context, *model.TimetableEntry) error
	GetByID(context.Context, uuid.UUID) (*model.TimetableEntryDetails, error)
	List(context.Context, model.TimetableFilter) ([]model.TimetableEntryDetails, error)
	Update(context.Context, *model.TimetableEntry) error
	Delete(context.Context, uuid.UUID) error
	CurrentTeacherSchedule(context.Context, uuid.UUID, model.TimetableWeekday) ([]model.TimetableEntryDetails, error)
	CurrentStudentSchedule(context.Context, uuid.UUID, model.TimetableWeekday) ([]model.TimetableEntryDetails, error)
	Upcoming(context.Context, model.TimetableTimeWindow) ([]model.TimetableEntryDetails, error)
}

type timetableSessionStore interface {
	GetByID(context.Context, uuid.UUID) (*model.AcademicSession, error)
	List(context.Context) ([]model.AcademicSession, error)
}

type timetableTermStore interface {
	GetByID(context.Context, uuid.UUID) (*model.Term, error)
	GetActiveBySessionID(context.Context, uuid.UUID) (*model.Term, error)
}

type timetableClassStore interface {
	GetByID(context.Context, uuid.UUID) (*model.Class, error)
}

type timetableSubjectStore interface {
	GetByID(context.Context, uuid.UUID) (*model.Subject, error)
}

type timetableAssignmentStore interface {
	CanTeachSubjectInClass(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID, ...uuid.UUID) (bool, error)
}

type timetableOfferingStore interface {
	BeginWorkflow(context.Context) (*sql.Tx, error)
	Offerings(context.Context, *sql.Tx, model.ResultPeriod) ([]model.EntityReference, error)
}

// TimetableInput accepts writable fields only; IDs and timestamps are generated
// by the service/database rather than accepted from an HTTP request.
type TimetableInput struct {
	AcademicSessionID uuid.UUID              `json:"academic_session_id"`
	TermID            uuid.UUID              `json:"term_id"`
	ClassID           uuid.UUID              `json:"class_id"`
	SubjectID         uuid.UUID              `json:"subject_id"`
	TeacherID         uuid.UUID              `json:"teacher_id"`
	DayOfWeek         model.TimetableWeekday `json:"day_of_week"`
	StartTime         string                 `json:"start_time"`
	EndTime           string                 `json:"end_time"`
}

// Pointer fields distinguish omitted fields from explicitly invalid zero values.
type TimetablePatch struct {
	AcademicSessionID *uuid.UUID              `json:"academic_session_id"`
	TermID            *uuid.UUID              `json:"term_id"`
	ClassID           *uuid.UUID              `json:"class_id"`
	SubjectID         *uuid.UUID              `json:"subject_id"`
	TeacherID         *uuid.UUID              `json:"teacher_id"`
	DayOfWeek         *model.TimetableWeekday `json:"day_of_week"`
	StartTime         *string                 `json:"start_time"`
	EndTime           *string                 `json:"end_time"`
}

type TimetableService struct {
	entries     timetableStore
	users       academicUserStore
	sessions    timetableSessionStore
	terms       timetableTermStore
	classes     timetableClassStore
	subjects    timetableSubjectStore
	assignments timetableAssignmentStore
	offerings   timetableOfferingStore
	location    *time.Location
	now         func() time.Time
}

func NewTimetableService(entries timetableStore, users academicUserStore,
	sessions timetableSessionStore, terms timetableTermStore, classes timetableClassStore,
	subjects timetableSubjectStore, assignments timetableAssignmentStore,
	offerings timetableOfferingStore) (*TimetableService, error) {
	location, err := time.LoadLocation("Africa/Lagos")
	if err != nil {
		return nil, fmt.Errorf("load school timezone: %w", err)
	}
	return &TimetableService{entries, users, sessions, terms, classes, subjects,
		assignments, offerings, location, time.Now}, nil
}

func timetableError(err error) error {
	switch {
	case errors.Is(err, sql.ErrNoRows), errors.Is(err, repository.ErrTimetableInvalidReference):
		return ErrNotFound
	case errors.Is(err, repository.ErrTimetableOverlap):
		return fmt.Errorf("%w: %s", ErrConflict, repository.ErrTimetableOverlap)
	case errors.Is(err, repository.ErrTermSessionMismatch):
		return fmt.Errorf("%w: term does not belong to academic session", ErrInvalidInput)
	case errors.Is(err, repository.ErrTimetableOffering),
		errors.Is(err, repository.ErrTimetableAssignment),
		errors.Is(err, repository.ErrTimetableInactiveTeacher),
		errors.Is(err, repository.ErrTimetableInvalidSchedule):
		return fmt.Errorf("%w: %s", ErrInvalidInput, err)
	default:
		return err
	}
}

// Only exact HH:MM or HH:MM:SS values are accepted, without timezone/fractions.
func timetableTime(value string) (string, error) {
	layout := "15:04:05"
	if len(value) == 5 {
		layout = "15:04"
	} else if len(value) != 8 {
		return "", fmt.Errorf("%w: times must be HH:MM or HH:MM:SS", ErrInvalidInput)
	}
	parsed, err := time.Parse(layout, value)
	if err != nil || parsed.Format(layout) != value {
		return "", fmt.Errorf("%w: times must be HH:MM or HH:MM:SS", ErrInvalidInput)
	}
	return parsed.Format("15:04:05"), nil
}

func (s *TimetableService) validatePeriod(ctx context.Context, session, term uuid.UUID) error {
	if session == uuid.Nil || term == uuid.Nil {
		return fmt.Errorf("%w: academic_session_id and term_id are required", ErrInvalidInput)
	}
	if _, err := s.sessions.GetByID(ctx, session); err != nil {
		return timetableError(err)
	}
	t, err := s.terms.GetByID(ctx, term)
	if err != nil {
		return timetableError(err)
	}
	if t.AcademicSessionID != session {
		return timetableError(repository.ErrTermSessionMismatch)
	}
	return nil
}

func (s *TimetableService) validateEntry(ctx context.Context, e *model.TimetableEntry) error {
	if e.ClassID == uuid.Nil || e.SubjectID == uuid.Nil || e.TeacherID == uuid.Nil {
		return fmt.Errorf("%w: class_id, subject_id and teacher_id are required", ErrInvalidInput)
	}
	if e.DayOfWeek < model.TimetableMonday || e.DayOfWeek > model.TimetableFriday {
		return fmt.Errorf("%w: day_of_week must be 1 (Monday) through 5 (Friday)", ErrInvalidInput)
	}
	var err error
	if e.StartTime, err = timetableTime(e.StartTime); err != nil {
		return err
	}
	if e.EndTime, err = timetableTime(e.EndTime); err != nil {
		return err
	}
	if e.StartTime >= e.EndTime {
		return fmt.Errorf("%w: start_time must be before end_time", ErrInvalidInput)
	}
	if err = s.validatePeriod(ctx, e.AcademicSessionID, e.TermID); err != nil {
		return err
	}
	if _, err = s.classes.GetByID(ctx, e.ClassID); err != nil {
		return timetableError(err)
	}
	if _, err = s.subjects.GetByID(ctx, e.SubjectID); err != nil {
		return timetableError(err)
	}
	teacher, err := s.users.GetUserByID(ctx, e.TeacherID)
	if err != nil {
		return timetableError(err)
	}
	if teacher.Role != model.RoleTeacher || !teacher.IsActive {
		return timetableError(repository.ErrTimetableInactiveTeacher)
	}
	if err = s.validateOffering(ctx, e); err != nil {
		return err
	}
	allowed, err := s.assignments.CanTeachSubjectInClass(ctx, e.TeacherID,
		e.SubjectID, e.ClassID, e.AcademicSessionID, e.TermID)
	if err != nil {
		return err
	}
	if !allowed {
		return timetableError(repository.ErrTimetableAssignment)
	}
	// The database checks overlaps atomically, including updates and races.
	return nil
}

func (s *TimetableService) validateOffering(ctx context.Context, e *model.TimetableEntry) error {
	tx, err := s.offerings.BeginWorkflow(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	offerings, err := s.offerings.Offerings(ctx, tx, model.ResultPeriod{
		ClassID: e.ClassID, AcademicSessionID: e.AcademicSessionID, TermID: e.TermID,
	})
	if err != nil {
		return err
	}
	for _, subject := range offerings {
		if subject.ID == e.SubjectID {
			return nil
		}
	}
	return timetableError(repository.ErrTimetableOffering)
}

func (s *TimetableService) Create(ctx context.Context, actor uuid.UUID, in TimetableInput) (*model.TimetableEntry, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	e := &model.TimetableEntry{ID: uuid.New(), AcademicSessionID: in.AcademicSessionID,
		TermID: in.TermID, ClassID: in.ClassID, SubjectID: in.SubjectID, TeacherID: in.TeacherID,
		DayOfWeek: in.DayOfWeek, StartTime: in.StartTime, EndTime: in.EndTime}
	if err := s.validateEntry(ctx, e); err != nil {
		return nil, err
	}
	if err := s.entries.Create(ctx, e); err != nil {
		return nil, timetableError(err)
	}
	return e, nil
}

func (s *TimetableService) GetByID(ctx context.Context, actor, id uuid.UUID) (*model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	if id == uuid.Nil {
		return nil, fmt.Errorf("%w: entry id is required", ErrInvalidInput)
	}
	e, err := s.entries.GetByID(ctx, id)
	return e, timetableError(err)
}

func (s *TimetableService) Update(ctx context.Context, actor, id uuid.UUID, p TimetablePatch) (*model.TimetableEntry, error) {
	details, err := s.GetByID(ctx, actor, id)
	if err != nil {
		return nil, err
	}
	if p == (TimetablePatch{}) {
		return nil, fmt.Errorf("%w: at least one timetable field is required", ErrInvalidInput)
	}
	e := details.TimetableEntry
	for _, field := range []struct{ target, value *uuid.UUID }{
		{&e.AcademicSessionID, p.AcademicSessionID}, {&e.TermID, p.TermID},
		{&e.ClassID, p.ClassID}, {&e.SubjectID, p.SubjectID}, {&e.TeacherID, p.TeacherID},
	} {
		if field.value != nil {
			*field.target = *field.value
		}
	}
	if p.DayOfWeek != nil {
		e.DayOfWeek = *p.DayOfWeek
	}
	if p.StartTime != nil {
		e.StartTime = *p.StartTime
	}
	if p.EndTime != nil {
		e.EndTime = *p.EndTime
	}
	if err = s.validateEntry(ctx, &e); err != nil {
		return nil, err
	}
	if err = s.entries.Update(ctx, &e); err != nil {
		return nil, timetableError(err)
	}
	return &e, nil
}

func (s *TimetableService) Delete(ctx context.Context, actor, id uuid.UUID) error {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleAdmin); err != nil {
		return err
	}
	if id == uuid.Nil {
		return fmt.Errorf("%w: entry id is required", ErrInvalidInput)
	}
	return timetableError(s.entries.Delete(ctx, id))
}

// List defaults to the active session and its active term. An explicit term
// implies its parent session; an explicit session uses its active term unless
// the caller also selects a historical term.
func (s *TimetableService) List(ctx context.Context, actor uuid.UUID, f model.TimetableFilter) ([]model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	if f.TermID != uuid.Nil && f.AcademicSessionID == uuid.Nil {
		t, err := s.terms.GetByID(ctx, f.TermID)
		if err != nil {
			return nil, timetableError(err)
		}
		f.AcademicSessionID = t.AcademicSessionID
	}
	if f.AcademicSessionID == uuid.Nil {
		sessions, err := s.sessions.List(ctx)
		if err != nil {
			return nil, err
		}
		for _, session := range sessions {
			if session.IsActive {
				f.AcademicSessionID = session.ID
				break
			}
		}
		if f.AcademicSessionID == uuid.Nil {
			return nil, fmt.Errorf("%w: no active academic session", ErrNotFound)
		}
	}
	if f.TermID == uuid.Nil {
		t, err := s.terms.GetActiveBySessionID(ctx, f.AcademicSessionID)
		if err != nil {
			return nil, timetableError(err)
		}
		f.TermID = t.ID
	}
	if err := s.validatePeriod(ctx, f.AcademicSessionID, f.TermID); err != nil {
		return nil, err
	}
	if f.ClassID != uuid.Nil {
		if _, err := s.classes.GetByID(ctx, f.ClassID); err != nil {
			return nil, timetableError(err)
		}
	}
	entries, err := s.entries.List(ctx, f)
	return entries, timetableError(err)
}

// Teacher methods accept only the verified actor ID from authentication context.
// No teacher selector is exposed to the caller.
func (s *TimetableService) TeacherWeek(ctx context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleTeacher); err != nil {
		return nil, err
	}
	return s.entries.CurrentTeacherSchedule(ctx, actor, 0)
}

func (s *TimetableService) TeacherToday(ctx context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleTeacher); err != nil {
		return nil, err
	}
	now := s.now().In(s.location)
	if now.Weekday() == time.Saturday || now.Weekday() == time.Sunday {
		return []model.TimetableEntryDetails{}, nil
	}
	entries, err := s.entries.CurrentTeacherSchedule(ctx, actor, model.TimetableWeekday(now.Weekday()))
	if err != nil {
		return nil, err
	}
	for i := range entries {
		// Build school-local instants to preserve subsecond boundary accuracy.
		start, err := time.ParseInLocation("2006-01-02 15:04:05", now.Format(time.DateOnly)+" "+entries[i].StartTime, s.location)
		if err != nil {
			return nil, fmt.Errorf("invalid stored timetable start time: %w", err)
		}
		end, err := time.ParseInLocation("2006-01-02 15:04:05", now.Format(time.DateOnly)+" "+entries[i].EndTime, s.location)
		if err != nil {
			return nil, fmt.Errorf("invalid stored timetable end time: %w", err)
		}
		switch {
		case now.Before(start):
			entries[i].Status = model.LessonUpcoming
		case now.Before(end):
			entries[i].Status = model.LessonOngoing
		default:
			entries[i].Status = model.LessonCompleted
		}
	}
	return entries, nil
}

// StudentWeek returns the authenticated student's recurring active-term schedule.
func (s *TimetableService) StudentWeek(ctx context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleStudent); err != nil {
		return nil, err
	}
	return s.entries.CurrentStudentSchedule(ctx, actor, 0)
}

// StudentToday returns the active student's lessons for the Lagos school day.
func (s *TimetableService) StudentToday(ctx context.Context, actor uuid.UUID) ([]model.TimetableEntryDetails, error) {
	if _, err := activeAcademicActor(ctx, s.users, actor, model.RoleStudent); err != nil {
		return nil, err
	}
	day := s.now().In(s.location).Weekday()
	if day == time.Saturday || day == time.Sunday {
		return []model.TimetableEntryDetails{}, nil
	}
	return s.entries.CurrentStudentSchedule(ctx, actor, model.TimetableWeekday(day))
}

// UpcomingLessons is an internal integration point for a future worker. It is
// deliberately not an HTTP endpoint and starts no timers or goroutines.
func (s *TimetableService) UpcomingLessons(ctx context.Context, w model.TimetableTimeWindow) ([]model.TimetableEntryDetails, error) {
	if w.DayOfWeek < model.TimetableMonday || w.DayOfWeek > model.TimetableFriday {
		return nil, timetableError(repository.ErrTimetableInvalidSchedule)
	}
	var err error
	if w.StartTime, err = timetableTime(w.StartTime); err != nil {
		return nil, err
	}
	if w.EndTime, err = timetableTime(w.EndTime); err != nil {
		return nil, err
	}
	if w.StartTime >= w.EndTime {
		return nil, fmt.Errorf("%w: window start must be before window end", ErrInvalidInput)
	}
	if err = s.validatePeriod(ctx, w.AcademicSessionID, w.TermID); err != nil {
		return nil, err
	}
	entries, err := s.entries.Upcoming(ctx, w)
	return entries, timetableError(err)
}
