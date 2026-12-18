package repository

import (
	"context"
	"database/sql"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

// GetStudentSubjects reads offerings for the student's active enrollment.
// Authorization belongs to the service.
func (r *StudentEnrollmentRepository) GetStudentSubjects(
	ctx context.Context,
	studentID uuid.UUID,
) (*model.StudentSubjectsResponse, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT e.academic_session_id, e.term_id, c.id, c.name,
		       s.id, s.name, teacher.id, teacher.full_name
		FROM student_enrollments e
		JOIN academic_sessions a
		  ON a.id = e.academic_session_id AND a.is_active
		JOIN terms t
		  ON t.id = e.term_id
		  AND t.academic_session_id = a.id AND t.is_active
		JOIN classes c ON c.id = e.class_id
		LEFT JOIN class_subject_offerings o
		  ON o.class_id = e.class_id
		  AND o.academic_session_id = e.academic_session_id
		  AND o.term_id = e.term_id
		LEFT JOIN subjects s ON s.id = o.subject_id
		LEFT JOIN teacher_subject_assignments assignment
		  ON assignment.class_id = o.class_id
		  AND assignment.academic_session_id = o.academic_session_id
		  AND assignment.term_id = o.term_id
		  AND assignment.subject_id = o.subject_id
		LEFT JOIN users teacher ON teacher.id = assignment.teacher_id
		WHERE e.student_id = $1
		ORDER BY s.name, s.id
	`, studentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := &model.StudentSubjectsResponse{
		Subjects: []model.StudentSubject{},
	}
	found := false
	for rows.Next() {
		var subjectID, teacherID uuid.NullUUID
		var subjectName, teacherName sql.NullString
		if err := rows.Scan(
			&result.AcademicSessionID,
			&result.TermID,
			&result.Class.ID,
			&result.Class.Name,
			&subjectID,
			&subjectName,
			&teacherID,
			&teacherName,
		); err != nil {
			return nil, err
		}
		found = true
		if !subjectID.Valid {
			continue
		}
		subject := model.StudentSubject{
			Subject: model.EntityReference{
				ID: subjectID.UUID, Name: subjectName.String,
			},
		}
		if teacherID.Valid && teacherName.Valid {
			subject.Teacher = &model.EntityReference{
				ID: teacherID.UUID, Name: teacherName.String,
			}
		}
		result.Subjects = append(result.Subjects, subject)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if !found {
		return nil, sql.ErrNoRows
	}
	return result, nil
}
