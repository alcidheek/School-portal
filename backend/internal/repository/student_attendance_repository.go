package repository

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

// GetStudentAttendancePage reads one enrolled student's selected term.
// The caller must supply the authenticated student's ID.
func (r *AttendanceRepository) GetStudentAttendancePage(
	ctx context.Context,
	studentID, sessionID, termID uuid.UUID,
	page int,
) (*model.StudentAttendancePage, error) {
	const pageSize = 5
	if studentID == uuid.Nil || sessionID == uuid.Nil || termID == uuid.Nil {
		return nil, fmt.Errorf("student, session and term are required")
	}
	if page < 1 || page > 1_000_000 {
		return nil, fmt.Errorf("attendance page is out of range")
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{
		Isolation: sql.LevelRepeatableRead,
		ReadOnly:  true,
	})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var classID uuid.UUID
	err = tx.QueryRowContext(ctx, `
		SELECT e.class_id
		FROM student_enrollments e
		JOIN terms t
		  ON t.id = e.term_id
		 AND t.academic_session_id = e.academic_session_id
		WHERE e.student_id = $1
		  AND e.academic_session_id = $2
		  AND e.term_id = $3
	`, studentID, sessionID, termID).Scan(&classID)
	if err != nil {
		return nil, err
	}

	// Both queries use the same authorized scope and database snapshot.
	const scope = `
		FROM attendance a
		JOIN terms t
		  ON t.id = a.term_id
		 AND t.academic_session_id = a.academic_session_id
		WHERE a.student_id = $1
		  AND a.academic_session_id = $2
		  AND a.term_id = $3
		  AND a.class_id = $4
		  AND a.date BETWEEN t.start_date AND t.end_date
		  AND a.date <=
		      (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date
	`

	result := &model.StudentAttendancePage{
		Attendance: make([]model.Attendance, 0),
		Page:       page,
		PageSize:   pageSize,
	}
	err = tx.QueryRowContext(ctx, `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE a.status = 'PRESENT'),
		       COUNT(*) FILTER (WHERE a.status = 'ABSENT')
	`+scope, studentID, sessionID, termID, classID).Scan(
		&result.Total,
		&result.Summary.PresentDays,
		&result.Summary.AbsentDays,
	)
	if err != nil {
		return nil, err
	}

	recorded := result.Summary.PresentDays + result.Summary.AbsentDays
	if recorded > 0 {
		rate := float64(result.Summary.PresentDays) / float64(recorded) * 100
		result.Summary.AttendanceRate = &rate
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT a.id, a.student_id, a.class_id, a.academic_session_id,
		       a.term_id, to_char(a.date, 'YYYY-MM-DD'), a.status,
		       a.recorded_by, a.created_at, a.updated_at
	`+scope+`
		ORDER BY a.date DESC, a.id DESC
		LIMIT $5 OFFSET $6
	`, studentID, sessionID, termID, classID, pageSize, int64(page-1)*pageSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var record model.Attendance
		if err := rows.Scan(
			&record.ID, &record.StudentID, &record.ClassID,
			&record.AcademicSessionID, &record.TermID,
			&record.Date, &record.Status, &record.RecordedBy,
			&record.CreatedAt, &record.UpdatedAt,
		); err != nil {
			return nil, err
		}
		result.Attendance = append(result.Attendance, record)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return result, nil
}
