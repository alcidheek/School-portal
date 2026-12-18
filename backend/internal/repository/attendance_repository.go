package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

var ErrDuplicateAttendance = errors.New("attendance already exists for a submitted student/date")
var ErrAttendancePolicy = errors.New("attendance date or academic period is not eligible")

type AttendanceRepository struct{ db *sql.DB }

func NewAttendanceRepository(db *sql.DB) *AttendanceRepository { return &AttendanceRepository{db: db} }

func (r *AttendanceRepository) CreateBatch(ctx context.Context, records []model.Attendance) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	// Any failed insert rolls back the entire class submission.
	defer tx.Rollback()
	if len(records) == 0 {
		return ErrResultWorkflowConflict
	}
	// Keep the lifecycle lock before the academic configuration lock, matching
	// lifecycle deletion and preventing period changes during policy validation.
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1)`, model.AcademicLifecycleLockKey); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(6006001)`); err != nil {
		return err
	}
	first := records[0]
	var eligible bool
	if err = tx.QueryRowContext(ctx, `
        SELECT EXISTS (
            SELECT 1
            FROM academic_sessions s
            JOIN terms t ON t.academic_session_id = s.id
            WHERE s.id = $1 AND s.is_active
              AND t.id = $2 AND t.is_active
              AND $3::date BETWEEN t.start_date AND t.end_date
              AND $3::date <=
                  (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date
              AND EXTRACT(ISODOW FROM $3::date) BETWEEN 1 AND 5
        )`,
		first.AcademicSessionID, first.TermID, first.Date,
	).Scan(&eligible); err != nil {
		return err
	}
	if !eligible {
		return ErrAttendancePolicy
	}
	var count int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM student_enrollments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3`, first.ClassID, first.AcademicSessionID, first.TermID).Scan(&count); err != nil {
		return err
	}
	if count != len(records) {
		return fmt.Errorf("%w: attendance roster changed; reload the selected class-term", ErrResultWorkflowConflict)
	}
	for i := range records {
		a := &records[i]
		if a.ClassID != first.ClassID || a.AcademicSessionID != first.AcademicSessionID || a.TermID != first.TermID || a.RecordedBy != first.RecordedBy || a.Date != first.Date {
			return ErrResultWorkflowConflict
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO attendance
   (id, student_id, class_id, academic_session_id, term_id, date, status, recorded_by)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING created_at, updated_at`,
			a.ID, a.StudentID, a.ClassID, a.AcademicSessionID, a.TermID, a.Date, a.Status, a.RecordedBy).Scan(&a.CreatedAt, &a.UpdatedAt)
		if err != nil {
			var pg *pq.Error
			if errors.As(err, &pg) && pg.Code == "23505" && pg.Constraint == "unique_student_attendance_date" {
				return ErrDuplicateAttendance
			}
			return fmt.Errorf("insert attendance: %w", err)
		}
	}
	return tx.Commit()
}

// Get attendance for a particular class, session, term and date.
func (r *AttendanceRepository) GetByClass(
	ctx context.Context,
	classID, sessionID, termID uuid.UUID, date string,
) ([]model.Attendance, error) {
	// Format the database DATE as YYYY-MM-DD for the API.
	query := `
        SELECT id, student_id, class_id, academic_session_id,
               term_id, to_char(date, 'YYYY-MM-DD'), status, recorded_by,
               created_at, updated_at
        FROM attendance
        WHERE class_id = $1
          AND academic_session_id = $2
          AND term_id = $3
          AND date = $4
        ORDER BY date DESC, student_id
    `

	rows, err := r.db.QueryContext(ctx, query, classID, sessionID, termID, date)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	records := make([]model.Attendance, 0)
	for rows.Next() {
		var attendance model.Attendance
		err := rows.Scan(
			&attendance.ID,
			&attendance.StudentID,
			&attendance.ClassID,
			&attendance.AcademicSessionID,
			&attendance.TermID,
			&attendance.Date,
			&attendance.Status,
			&attendance.RecordedBy,
			&attendance.CreatedAt,
			&attendance.UpdatedAt,
		)
		if err != nil {
			return nil, err
		}
		records = append(records, attendance)
	}

	return records, rows.Err()
}

// GetHistoryByClass summarizes submitted attendance dates for one class period.
func (r *AttendanceRepository) GetHistoryByClass(
	ctx context.Context,
	classID, sessionID, termID uuid.UUID,
) ([]model.AttendanceHistoryEntry, error) {
	query := `
        SELECT to_char(date, 'YYYY-MM-DD'),
               COUNT(*) FILTER (WHERE status = 'PRESENT'),
               COUNT(*) FILTER (WHERE status = 'ABSENT')
        FROM attendance
        WHERE class_id = $1
          AND academic_session_id = $2
          AND term_id = $3
        GROUP BY date
        ORDER BY date DESC
    `

	rows, err := r.db.QueryContext(ctx, query, classID, sessionID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	history := make([]model.AttendanceHistoryEntry, 0)
	for rows.Next() {
		var entry model.AttendanceHistoryEntry
		if err := rows.Scan(&entry.Date, &entry.Present, &entry.Absent); err != nil {
			return nil, err
		}
		history = append(history, entry)
	}

	return history, rows.Err()
}

// Get one student's attendance. The service supplies the authenticated student ID.
func (r *AttendanceRepository) GetByStudent(
	ctx context.Context,
	studentID uuid.UUID, f model.AttendanceFilter,
) ([]model.Attendance, error) {
	// Format the database DATE as YYYY-MM-DD for the API.
	query := `
        SELECT id, student_id, class_id, academic_session_id,
               term_id, to_char(date, 'YYYY-MM-DD'), status, recorded_by,
               created_at, updated_at
        FROM attendance
        WHERE student_id = $1
          AND ($2 = '00000000-0000-0000-0000-000000000000'::uuid OR class_id = $2)
          AND ($3 = '00000000-0000-0000-0000-000000000000'::uuid OR academic_session_id = $3)
          AND ($4 = '00000000-0000-0000-0000-000000000000'::uuid OR term_id = $4)
          AND (NULLIF($5, '')::date IS NULL OR date = NULLIF($5, '')::date)
        ORDER BY date DESC, student_id
    `

	rows, err := r.db.QueryContext(ctx, query, studentID, f.ClassID, f.AcademicSessionID, f.TermID, f.Date)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	records := make([]model.Attendance, 0)
	for rows.Next() {
		var attendance model.Attendance
		err := rows.Scan(
			&attendance.ID,
			&attendance.StudentID,
			&attendance.ClassID,
			&attendance.AcademicSessionID,
			&attendance.TermID,
			&attendance.Date,
			&attendance.Status,
			&attendance.RecordedBy,
			&attendance.CreatedAt,
			&attendance.UpdatedAt,
		)
		if err != nil {
			return nil, err
		}
		records = append(records, attendance)
	}

	return records, rows.Err()
}

// Get attendance across classes using the admin's optional filters.
func (r *AttendanceRepository) GetForAdmin(
	ctx context.Context,
	f model.AttendanceFilter,
) ([]model.Attendance, error) {
	// Format the database DATE as YYYY-MM-DD for the API.
	query := `
        SELECT id, student_id, class_id, academic_session_id,
               term_id, to_char(date, 'YYYY-MM-DD'), status, recorded_by,
               created_at, updated_at
        FROM attendance
        WHERE ($1 = '00000000-0000-0000-0000-000000000000'::uuid OR student_id = $1)
          AND ($2 = '00000000-0000-0000-0000-000000000000'::uuid OR class_id = $2)
          AND ($3 = '00000000-0000-0000-0000-000000000000'::uuid OR academic_session_id = $3)
          AND ($4 = '00000000-0000-0000-0000-000000000000'::uuid OR term_id = $4)
          AND (NULLIF($5, '')::date IS NULL OR date = NULLIF($5, '')::date)
        ORDER BY date DESC, student_id
    `

	rows, err := r.db.QueryContext(ctx, query, f.StudentID, f.ClassID, f.AcademicSessionID, f.TermID, f.Date)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	records := make([]model.Attendance, 0)
	for rows.Next() {
		var attendance model.Attendance
		err := rows.Scan(
			&attendance.ID,
			&attendance.StudentID,
			&attendance.ClassID,
			&attendance.AcademicSessionID,
			&attendance.TermID,
			&attendance.Date,
			&attendance.Status,
			&attendance.RecordedBy,
			&attendance.CreatedAt,
			&attendance.UpdatedAt,
		)
		if err != nil {
			return nil, err
		}
		records = append(records, attendance)
	}

	return records, rows.Err()
}
