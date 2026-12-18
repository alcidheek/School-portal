package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

var (
	ErrTimetableOverlap          = errors.New("class or teacher timetable overlaps an existing lesson")
	ErrTimetableOffering         = errors.New("subject is not offered for this class and term")
	ErrTimetableAssignment       = errors.New("teacher is not assigned to this class and subject for this term")
	ErrTimetableInactiveTeacher  = errors.New("timetable requires an active teacher account")
	ErrTimetableInvalidReference = errors.New("timetable references a missing academic record")
	ErrTimetableInvalidSchedule  = errors.New("invalid timetable weekday or time range")
)

type TimetableRepository struct{ db *sql.DB }

func NewTimetableRepository(db *sql.DB) *TimetableRepository {
	return &TimetableRepository{db: db}
}

// Each mutation is a single atomic statement. The migration's exclusion and
// foreign key constraints arbitrate concurrent writers, including reassignment.
func (r *TimetableRepository) Create(ctx context.Context, e *model.TimetableEntry) error {
	err := r.db.QueryRowContext(ctx, `INSERT INTO timetable_entries
		(id,academic_session_id,term_id,class_id,subject_id,teacher_id,day_of_week,start_time,end_time)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8::time,$9::time)
		RETURNING created_at,updated_at`, e.ID, e.AcademicSessionID, e.TermID,
		e.ClassID, e.SubjectID, e.TeacherID, e.DayOfWeek, e.StartTime, e.EndTime).
		Scan(&e.CreatedAt, &e.UpdatedAt)
	return timetableDatabaseError(err)
}

func (r *TimetableRepository) Update(ctx context.Context, e *model.TimetableEntry) error {
	err := r.db.QueryRowContext(ctx, `UPDATE timetable_entries SET
		academic_session_id=$2,term_id=$3,class_id=$4,subject_id=$5,teacher_id=$6,
		day_of_week=$7,start_time=$8::time,end_time=$9::time WHERE id=$1
		RETURNING created_at,updated_at`, e.ID, e.AcademicSessionID, e.TermID,
		e.ClassID, e.SubjectID, e.TeacherID, e.DayOfWeek, e.StartTime, e.EndTime).
		Scan(&e.CreatedAt, &e.UpdatedAt)
	return timetableDatabaseError(err)
}

func (r *TimetableRepository) Delete(ctx context.Context, id uuid.UUID) error {
	result, err := r.db.ExecContext(ctx, `DELETE FROM timetable_entries WHERE id=$1`, id)
	if err != nil {
		return timetableDatabaseError(err)
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

const timetableDetailsSelect = `SELECT e.id,e.academic_session_id,e.term_id,
	e.class_id,e.subject_id,e.teacher_id,e.day_of_week,
	to_char(e.start_time,'HH24:MI:SS'),to_char(e.end_time,'HH24:MI:SS'),
	e.created_at,e.updated_at,c.name,s.name,a.name,t.name
	FROM timetable_entries e
	JOIN classes c ON c.id=e.class_id
	JOIN subjects s ON s.id=e.subject_id
	JOIN academic_sessions a ON a.id=e.academic_session_id
	JOIN terms t ON t.id=e.term_id AND t.academic_session_id=e.academic_session_id`

func scanTimetableDetails(row interface{ Scan(...any) error }) (*model.TimetableEntryDetails, error) {
	e := &model.TimetableEntryDetails{}
	err := row.Scan(&e.ID, &e.AcademicSessionID, &e.TermID, &e.ClassID,
		&e.SubjectID, &e.TeacherID, &e.DayOfWeek, &e.StartTime, &e.EndTime,
		&e.CreatedAt, &e.UpdatedAt, &e.ClassName, &e.SubjectName,
		&e.AcademicSessionName, &e.TermName)
	if err != nil {
		return nil, err
	}
	return e, nil
}

func (r *TimetableRepository) GetByID(ctx context.Context, id uuid.UUID) (*model.TimetableEntryDetails, error) {
	return scanTimetableDetails(r.db.QueryRowContext(ctx, timetableDetailsSelect+` WHERE e.id=$1`, id))
}

// List supports explicit historical periods. The service resolves lifecycle
// defaults and validates filters before using this general-purpose query.
func (r *TimetableRepository) List(ctx context.Context, f model.TimetableFilter) ([]model.TimetableEntryDetails, error) {
	conditions, args := timetableConditions(f)
	return r.query(ctx, conditions, args)
}

func timetableConditions(f model.TimetableFilter) ([]string, []any) {
	conditions := make([]string, 0, 5)
	args := make([]any, 0, 5)
	add := func(column string, value any) {
		args = append(args, value)
		conditions = append(conditions, fmt.Sprintf("%s=$%d", column, len(args)))
	}
	if f.AcademicSessionID != uuid.Nil {
		add("e.academic_session_id", f.AcademicSessionID)
	}
	if f.TermID != uuid.Nil {
		add("e.term_id", f.TermID)
	}
	if f.ClassID != uuid.Nil {
		add("e.class_id", f.ClassID)
	}
	if f.TeacherID != uuid.Nil {
		add("e.teacher_id", f.TeacherID)
	}
	if f.DayOfWeek != 0 {
		add("e.day_of_week", f.DayOfWeek)
	}
	return conditions, args
}

func (r *TimetableRepository) query(ctx context.Context, conditions []string, args []any) ([]model.TimetableEntryDetails, error) {
	query := timetableDetailsSelect
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}
	rows, err := r.db.QueryContext(ctx, query+` ORDER BY e.day_of_week,e.start_time,e.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries := make([]model.TimetableEntryDetails, 0)
	for rows.Next() {
		e, err := scanTimetableDetails(rows)
		if err != nil {
			return nil, err
		}
		entries = append(entries, *e)
	}
	return entries, rows.Err()
}

func (r *TimetableRepository) ListBySessionAndTerm(ctx context.Context, session, term uuid.UUID) ([]model.TimetableEntryDetails, error) {
	return r.List(ctx, model.TimetableFilter{AcademicSessionID: session, TermID: term})
}

func (r *TimetableRepository) ListByClassAndTerm(ctx context.Context, class, term uuid.UUID) ([]model.TimetableEntryDetails, error) {
	return r.List(ctx, model.TimetableFilter{ClassID: class, TermID: term})
}

func (r *TimetableRepository) ListByTeacherAndTerm(ctx context.Context, teacher, term uuid.UUID) ([]model.TimetableEntryDetails, error) {
	if teacher == uuid.Nil {
		return nil, ErrTimetableInactiveTeacher
	}
	return r.List(ctx, model.TimetableFilter{TeacherID: teacher, TermID: term})
}

// CurrentTeacherSchedule receives identity from the service, never directly
// from a query parameter. Lifecycle filtering occurs in this same SQL snapshot.
// A zero weekday selects the whole week; 1 through 5 select today's lessons.
func (r *TimetableRepository) CurrentTeacherSchedule(ctx context.Context, teacher uuid.UUID, day model.TimetableWeekday) ([]model.TimetableEntryDetails, error) {
	if teacher == uuid.Nil {
		return nil, ErrTimetableInactiveTeacher
	}
	conditions, args := timetableConditions(model.TimetableFilter{TeacherID: teacher, DayOfWeek: day})
	conditions = append(conditions, "a.is_active", "t.is_active",
		"EXISTS (SELECT 1 FROM users u WHERE u.id=e.teacher_id AND u.is_active AND u.role='TEACHER')")
	return r.query(ctx, conditions, args)
}

// CurrentStudentSchedule reads active-term lessons for the student's enrolled
// class. Student identity is supplied by the service. A zero weekday selects
// the whole week; 1 through 5 select a single day's lessons.
func (r *TimetableRepository) CurrentStudentSchedule(
	ctx context.Context,
	student uuid.UUID,
	day model.TimetableWeekday,
) ([]model.TimetableEntryDetails, error) {
	if student == uuid.Nil ||
		day < 0 || day > model.TimetableFriday {
		return nil, ErrTimetableInvalidSchedule
	}

	conditions, args := timetableConditions(model.TimetableFilter{
		DayOfWeek: day,
	})
	args = append(args, student)
	conditions = append(conditions,
		"a.is_active",
		"t.is_active",
		"(CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date BETWEEN t.start_date AND t.end_date",
		fmt.Sprintf(`EXISTS (
			SELECT 1
			FROM student_enrollments enrollment
			JOIN users student ON student.id = enrollment.student_id
			WHERE enrollment.student_id = $%d
			  AND student.role = 'STUDENT' AND student.is_active
			  AND enrollment.class_id = e.class_id
			  AND enrollment.academic_session_id = e.academic_session_id
			  AND enrollment.term_id = e.term_id
		)`, len(args)),
	)
	return r.query(ctx, conditions, args)
}

// Upcoming returns lessons starting in [StartTime, EndTime) for an explicit
// term and weekday. The caller determines the school-local date/time window.
// No worker or notification delivery is started here.
func (r *TimetableRepository) Upcoming(ctx context.Context, w model.TimetableTimeWindow) ([]model.TimetableEntryDetails, error) {
	if w.AcademicSessionID == uuid.Nil || w.TermID == uuid.Nil {
		return nil, ErrTermRequired
	}
	if w.DayOfWeek < model.TimetableMonday || w.DayOfWeek > model.TimetableFriday {
		return nil, ErrTimetableInvalidSchedule
	}
	conditions, args := timetableConditions(model.TimetableFilter{
		AcademicSessionID: w.AcademicSessionID, TermID: w.TermID, DayOfWeek: w.DayOfWeek,
	})
	args = append(args, w.StartTime, w.EndTime)
	conditions = append(conditions,
		fmt.Sprintf("e.start_time >= $%d::time AND e.start_time < $%d::time", len(args)-1, len(args)),
		"a.is_active", "t.is_active",
		"EXISTS (SELECT 1 FROM users u WHERE u.id=e.teacher_id AND u.is_active AND u.role='TEACHER')")
	return r.query(ctx, conditions, args)
}

func timetableDatabaseError(err error) error {
	var pg *pq.Error
	if !errors.As(err, &pg) {
		return err
	}
	switch pg.Code {
	case "23P01":
		return ErrTimetableOverlap
	case "P6021":
		return ErrTimetableInactiveTeacher
	case "23503":
		switch pg.Constraint {
		case "timetable_term_context_fk":
			return ErrTermSessionMismatch
		case "timetable_offering_fk":
			return ErrTimetableOffering
		case "timetable_assignment_fk":
			return ErrTimetableAssignment
		default:
			return ErrTimetableInvalidReference
		}
	case "23514", "22007", "22008":
		return ErrTimetableInvalidSchedule
	}
	return err
}
