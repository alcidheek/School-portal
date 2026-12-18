package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

var ErrDuplicateResult = errors.New("result already exists for this student, subject, class, session and term")

type ResultRepository struct {
	db *sql.DB
}

func NewResultRepository(db *sql.DB) *ResultRepository {
	return &ResultRepository{db: db}
}

// GetClassSubjectResults returns results for one class, subject, session and term.
// The service must verify the teacher's assignment before calling this method.
func (r *ResultRepository) GetClassSubjectResults(
	ctx context.Context,
	classID uuid.UUID,
	subjectID uuid.UUID,
	academicSessionID uuid.UUID,
	termID uuid.UUID,
	teacherID uuid.UUID,
) ([]model.ResultDetails, error) {
	query := `
		SELECT
			r.id,
			u.id, u.full_name,
			sub.id, sub.name,
			c.id, c.name,
			s.id, s.name,
			t.id, t.name,
			r.ca_score, r.exam_score, r.total_score,
			r.grade, r.remark, r.created_at
		FROM results r
		JOIN users u ON u.id = r.student_id
		JOIN subjects sub ON sub.id = r.subject_id
		JOIN classes c ON c.id = r.class_id
		JOIN academic_sessions s ON s.id = r.academic_session_id
		JOIN terms t ON t.id = r.term_id
		WHERE r.class_id = $1
		  AND r.subject_id = $2
		  AND r.academic_session_id = $3
		  AND r.term_id = $4
		  AND EXISTS(SELECT 1 FROM teacher_subject_assignments a JOIN users actor ON actor.id=a.teacher_id WHERE a.teacher_id=$5 AND a.class_id=r.class_id AND a.subject_id=r.subject_id AND a.academic_session_id=r.academic_session_id AND a.term_id=r.term_id AND actor.role='TEACHER' AND actor.is_active)
		ORDER BY u.full_name, u.id
	`

	rows, err := r.db.QueryContext(ctx, query, classID, subjectID, academicSessionID, termID, teacherID)
	if err != nil {
		return nil, fmt.Errorf("get class subject results: %w", err)
	}
	defer rows.Close()

	results := make([]model.ResultDetails, 0)
	for rows.Next() {
		var result model.ResultDetails
		if err := rows.Scan(
			&result.ID,
			&result.Student.ID,
			&result.Student.Name,
			&result.Subject.ID,
			&result.Subject.Name,
			&result.Class.ID,
			&result.Class.Name,
			&result.AcademicSession.ID,
			&result.AcademicSession.Name,
			&result.Term.ID,
			&result.Term.Name,
			&result.CAScore,
			&result.ExamScore,
			&result.TotalScore,
			&result.Grade,
			&result.Remark,
			&result.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan class subject result: %w", err)
		}
		results = append(results, result)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate class subject results: %w", err)
	}

	return results, nil
}

func (r *ResultRepository) GetStudentResults(
	ctx context.Context,
	studentID uuid.UUID,
	academicSessionID uuid.UUID,
	termID uuid.UUID,
) ([]model.ResultDetails, error) {
	query := `
		WITH published_subject_results AS (
			SELECT
				crs.student_id, v.class_id, v.academic_session_id, v.term_id,
				crs.subject_id, crs.subject_name, crs.ca_score, crs.exam_score,
				crs.total_score, crs.grade, r.id AS result_id,
				r.remark, r.created_at
			FROM class_term_publications p
			JOIN class_result_versions v
			  ON v.id = p.result_version_id
			 AND v.status = 'admin_approved'
			JOIN class_result_subjects crs ON crs.version_id = v.id
			JOIN results r
			  ON r.student_id = crs.student_id
			 AND r.subject_id = crs.subject_id
			 AND r.class_id = v.class_id
			 AND r.academic_session_id = v.academic_session_id
			 AND r.term_id = v.term_id
			WHERE p.result_version_id IS NOT NULL

			UNION ALL

			SELECT
				r.student_id, r.class_id, r.academic_session_id, r.term_id,
				r.subject_id, sub.name, r.ca_score, r.exam_score,
				r.total_score, r.grade, r.id AS result_id,
				r.remark, r.created_at
			FROM class_term_publications p
			JOIN results r
			  ON r.class_id = p.class_id
			 AND r.academic_session_id = p.academic_session_id
			 AND r.term_id = p.term_id
			JOIN subjects sub ON sub.id = r.subject_id
			JOIN result_batches b
			  ON b.class_id = r.class_id
			 AND b.academic_session_id = r.academic_session_id
			 AND b.term_id = r.term_id
			 AND b.subject_id = r.subject_id
			 AND b.status = 'approved'
			JOIN class_subject_offerings o
			  ON o.class_id = r.class_id
			 AND o.academic_session_id = r.academic_session_id
			 AND o.term_id = r.term_id
			 AND o.subject_id = r.subject_id
			WHERE p.result_version_id IS NULL
		)
		SELECT
			psr.result_id,
			u.id, u.full_name,
			psr.subject_id, psr.subject_name,
			c.id, c.name,
			s.id, s.name,
			t.id, t.name,
			psr.ca_score, psr.exam_score, psr.total_score,
			psr.grade, psr.remark, psr.created_at
		FROM published_subject_results psr
		JOIN users u ON u.id = psr.student_id
		JOIN classes c ON c.id = psr.class_id
		JOIN academic_sessions s ON s.id = psr.academic_session_id
		JOIN terms t ON t.id = psr.term_id
		WHERE psr.student_id = $1
		  AND psr.academic_session_id = $2
		  AND psr.term_id = $3
		ORDER BY psr.subject_name, psr.subject_id
	`

	rows, err := r.db.QueryContext(ctx, query, studentID, academicSessionID, termID)
	if err != nil {
		return nil, fmt.Errorf("get student results: %w", err)
	}
	defer rows.Close()

	results := make([]model.ResultDetails, 0)
	for rows.Next() {
		var result model.ResultDetails
		if err := rows.Scan(
			&result.ID,
			&result.Student.ID,
			&result.Student.Name,
			&result.Subject.ID,
			&result.Subject.Name,
			&result.Class.ID,
			&result.Class.Name,
			&result.AcademicSession.ID,
			&result.AcademicSession.Name,
			&result.Term.ID,
			&result.Term.Name,
			&result.CAScore,
			&result.ExamScore,
			&result.TotalScore,
			&result.Grade,
			&result.Remark,
			&result.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan student result: %w", err)
		}

		results = append(results, result)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate student results: %w", err)
	}

	return results, nil
}

func (r *ResultRepository) GetPublishedClassReportCard(
	ctx context.Context,
	studentID uuid.UUID,
	academicSessionID uuid.UUID,
	termID uuid.UUID,
	classIDs ...uuid.UUID,
) (*model.PublishedClassReportCard, error) {
	card := &model.PublishedClassReportCard{Subjects: []model.PublishedReportCardSubject{}}
	var attendancePresent, attendanceExpected, attendanceRecordedCount sql.NullInt64
	var classID any
	if len(classIDs) > 0 {
		classID = classIDs[0]
	}
	err := r.db.QueryRowContext(ctx, `
		SELECT
			v.id, v.class_id, v.academic_session_id, v.term_id,
			v.version_number, v.status, v.compiled_by, v.compiled_at,
			v.class_teacher_signed_by, v.class_teacher_signed_at,
			v.admin_approved_by, v.admin_approved_at,
			p.published_by, p.published_at,
			crs.student_id, u.full_name, COALESCE(u.admission_number, ''),
			COALESCE(v.class_teacher_signer_name_snapshot, class_teacher.full_name, ''),
			COALESCE(v.administrator_signer_name_snapshot, administrator.full_name, ''),
			v.class_teacher_signature_object_key,
			v.administrator_signature_object_key,
			crs.total_score, crs.average_score,
			crs.class_position, crs.rank_cohort_size,
			crs.class_teacher_remark, crs.administrator_remark,
			crs.attendance_present, crs.attendance_expected,
			crs.attendance_recorded_count,
			c.id, c.name, s.id, s.name, t.id, t.name
		FROM class_term_publications p
		JOIN class_result_versions v
		  ON v.id=p.result_version_id
		 AND v.status='admin_approved'
		JOIN class_result_students crs ON crs.version_id=v.id
		JOIN users u ON u.id=crs.student_id
		LEFT JOIN users class_teacher ON class_teacher.id=v.class_teacher_signed_by
		LEFT JOIN users administrator ON administrator.id=v.admin_approved_by
		JOIN classes c ON c.id=v.class_id
		JOIN academic_sessions s ON s.id=v.academic_session_id
		JOIN terms t ON t.id=v.term_id
		WHERE crs.student_id=$1
		  AND v.academic_session_id=$2
		  AND v.term_id=$3
		  AND ($4::uuid IS NULL OR v.class_id=$4)
	`, studentID, academicSessionID, termID, classID).Scan(
		&card.Version.ID, &card.Version.ClassID,
		&card.Version.AcademicSessionID, &card.Version.TermID,
		&card.Version.VersionNumber, &card.Version.Status,
		&card.Version.CompiledBy, &card.Version.CompiledAt,
		&card.Version.ClassTeacherSignedBy, &card.Version.ClassTeacherSignedAt,
		&card.Version.AdminApprovedBy, &card.Version.AdminApprovedAt,
		&card.Publication.PublishedBy, &card.Publication.PublishedAt,
		&card.Student.Student.ID, &card.Student.Student.Name,
		&card.Student.AdmissionNumber, &card.ClassTeacherSignerName,
		&card.AdministratorSignerName,
		&card.Version.ClassTeacherSignatureObjectKey,
		&card.Version.AdministratorSignatureObjectKey,
		&card.Student.TotalScore, &card.Student.AverageScore,
		&card.Student.ClassPosition, &card.Student.RankCohortSize,
		&card.Student.ClassTeacherRemark, &card.Student.AdminRemark,
		&attendancePresent, &attendanceExpected, &attendanceRecordedCount,
		&card.Class.ID, &card.Class.Name,
		&card.AcademicSession.ID, &card.AcademicSession.Name,
		&card.Term.ID, &card.Term.Name,
	)
	if err != nil {
		return nil, err
	}
	card.Publication.ResultPeriod = model.ResultPeriod{
		ClassID:           card.Version.ClassID,
		AcademicSessionID: card.Version.AcademicSessionID,
		TermID:            card.Version.TermID,
	}
	card.Publication.ResultVersionID = &card.Version.ID
	if attendancePresent.Valid {
		value := int(attendancePresent.Int64)
		card.Student.AttendancePresent = &value
	}
	if attendanceExpected.Valid {
		value := int(attendanceExpected.Int64)
		card.Student.AttendanceExpected = &value
	}
	if attendanceRecordedCount.Valid {
		value := int(attendanceRecordedCount.Int64)
		card.Student.AttendanceRecordedCount = &value
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT subject_id, subject_name, ca_score, exam_score, total_score, grade
		FROM class_result_subjects
		WHERE version_id=$1 AND student_id=$2
		ORDER BY subject_name, subject_id
	`, card.Version.ID, studentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var subject model.PublishedReportCardSubject
		if err = rows.Scan(
			&subject.Subject.ID, &subject.Subject.Name,
			&subject.CAScore, &subject.ExamScore,
			&subject.TotalScore, &subject.Grade,
		); err != nil {
			return nil, err
		}
		card.Student.RequiredSubjectIDs = append(card.Student.RequiredSubjectIDs, subject.Subject.ID)
		card.Subjects = append(card.Subjects, subject)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return card, nil
}
