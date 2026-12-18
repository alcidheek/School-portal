package repository

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

// The service owns this transaction and must commit or roll it back.
func (r *StudentEnrollmentRepository) BeginTeacherStudentRead(
	ctx context.Context,
) (*sql.Tx, error) {
	return r.db.BeginTx(ctx, &sql.TxOptions{
		Isolation: sql.LevelRepeatableRead,
		ReadOnly:  true,
	})
}

func (r *StudentEnrollmentRepository) StudentRosterStudents(
	ctx context.Context,
	tx *sql.Tx,
	classID, sessionID, termID uuid.UUID,
	role model.TeacherStudentAssignmentRole,
) ([]model.TeacherStudent, error) {
	if role != model.TeacherStudentClassTeacher &&
		role != model.TeacherStudentSubjectTeacher {
		return nil, fmt.Errorf("invalid student roster assignment role")
	}

	includePhones := role == model.TeacherStudentClassTeacher
	columns := `
		u.id, u.full_name,
		COALESCE(u.admission_number, ''), u.is_active
	`
	if includePhones {
		columns += `, COALESCE(u.phone, ''), COALESCE(u.guardian_phone, '')`
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT `+columns+`
		FROM student_enrollments e
		JOIN users u ON u.id=e.student_id
		WHERE e.class_id=$1
		  AND e.academic_session_id=$2
		  AND e.term_id=$3
		  AND u.role='STUDENT'
		ORDER BY u.full_name, u.id
	`, classID, sessionID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	students := make([]model.TeacherStudent, 0)
	for rows.Next() {
		var student model.TeacherStudent
		var phone, guardianPhone string
		fields := []any{
			&student.ID,
			&student.Name,
			&student.AdmissionNumber,
			&student.IsActive,
		}
		if includePhones {
			fields = append(fields, &phone, &guardianPhone)
		}
		if err := rows.Scan(fields...); err != nil {
			return nil, err
		}
		if includePhones {
			student.Phone = &phone
			student.GuardianPhone = &guardianPhone
		}
		students = append(students, student)
	}
	return students, rows.Err()
}

func (r *StudentEnrollmentRepository) IsActiveStudentRosterTeacher(
	ctx context.Context,
	tx *sql.Tx,
	teacherID uuid.UUID,
) (bool, error) {
	var active bool
	err := tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM users
			WHERE id=$1 AND role='TEACHER' AND is_active
		)
	`, teacherID).Scan(&active)
	return active, err
}

func (r *StudentEnrollmentRepository) IsActiveStudentRosterPeriod(
	ctx context.Context,
	tx *sql.Tx,
	sessionID, termID uuid.UUID,
) (bool, error) {
	var active bool
	err := tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM terms t
			JOIN academic_sessions s ON s.id=t.academic_session_id
			WHERE s.id=$1 AND t.id=$2
			  AND s.is_active AND t.is_active
		)
	`, sessionID, termID).Scan(&active)
	return active, err
}

func (r *StudentEnrollmentRepository) StudentRosterClassTeacherIDs(
	ctx context.Context,
	tx *sql.Tx,
	teacherID, sessionID, termID uuid.UUID,
) ([]uuid.UUID, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT class_id
		FROM class_teacher_assignments
		WHERE teacher_id=$1
		  AND academic_session_id=$2 AND term_id=$3
	`, teacherID, sessionID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *StudentEnrollmentRepository) StudentRosterSubjectTeacherIDs(
	ctx context.Context,
	tx *sql.Tx,
	teacherID, sessionID, termID uuid.UUID,
) ([]uuid.UUID, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT class_id
		FROM teacher_subject_assignments
		WHERE teacher_id=$1
		  AND academic_session_id=$2 AND term_id=$3
	`, teacherID, sessionID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *StudentEnrollmentRepository) StudentRosterClassDetails(
	ctx context.Context,
	tx *sql.Tx,
	classIDs []uuid.UUID,
) ([]model.EntityReference, error) {
	classes := make([]model.EntityReference, 0)
	if len(classIDs) == 0 {
		return classes, nil
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT id, name
		FROM classes
		WHERE id=ANY($1::uuid[])
		ORDER BY name, id
	`, pq.Array(classIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var class model.EntityReference
		if err := rows.Scan(&class.ID, &class.Name); err != nil {
			return nil, err
		}
		classes = append(classes, class)
	}
	return classes, rows.Err()
}

func (r *StudentEnrollmentRepository) StudentRosterClassCounts(
	ctx context.Context,
	tx *sql.Tx,
	classIDs []uuid.UUID,
	sessionID, termID uuid.UUID,
) (map[uuid.UUID]int, error) {
	counts := make(map[uuid.UUID]int)
	if len(classIDs) == 0 {
		return counts, nil
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT e.class_id, count(*)
		FROM student_enrollments e
		JOIN users u ON u.id=e.student_id
		WHERE e.class_id=ANY($1::uuid[])
		  AND e.academic_session_id=$2 AND e.term_id=$3
		  AND u.role='STUDENT'
		GROUP BY e.class_id
	`, pq.Array(classIDs), sessionID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var classID uuid.UUID
		var count int
		if err := rows.Scan(&classID, &count); err != nil {
			return nil, err
		}
		counts[classID] = count
	}
	return counts, rows.Err()
}
