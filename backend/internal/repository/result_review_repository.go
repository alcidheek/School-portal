package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
	"strings"
)

// SaveClassResultRemarks updates remarks for one immutable result version.
// Authorization and transaction ownership stay with the service layer.
func (r *ResultRepository) SaveClassResultRemarks(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	role model.Role,
	versionID uuid.UUID,
	remarks map[uuid.UUID]string,
) error {
	if tx == nil || actor == uuid.Nil || versionID == uuid.Nil || len(remarks) == 0 {
		return fmt.Errorf("invalid class result remarks request")
	}
	if role != model.RoleTeacher && role != model.RoleAdmin {
		return fmt.Errorf("role cannot edit class result remarks")
	}

	var status string
	if err := tx.QueryRowContext(ctx, `
		SELECT status FROM class_result_versions WHERE id=$1 FOR UPDATE
	`, versionID).Scan(&status); err != nil {
		return err
	}
	if (role == model.RoleTeacher && status != "compiled" && status != "returned") ||
		(role == model.RoleAdmin && status != "class_teacher_signed") {
		return fmt.Errorf("class result version is not open for this actor's remarks")
	}

	for studentID, remark := range remarks {
		remark = strings.TrimSpace(remark)
		if studentID == uuid.Nil || len(remark) > 2000 {
			return fmt.Errorf("invalid student remark")
		}

		var result sql.Result
		var err error
		switch role {
		case model.RoleTeacher:
			result, err = tx.ExecContext(ctx, `
				UPDATE class_result_students
				SET class_teacher_remark=$3
				WHERE version_id=$1 AND student_id=$2
			`, versionID, studentID, remark)
		case model.RoleAdmin:
			result, err = tx.ExecContext(ctx, `
				UPDATE class_result_students
				SET administrator_remark=$3
				WHERE version_id=$1 AND student_id=$2
			`, versionID, studentID, remark)
		}
		if err != nil {
			return err
		}
		updated, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if updated != 1 {
			return sql.ErrNoRows
		}
	}

	_, err := tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id)
		VALUES ($1, 'remarks_updated', $2)
	`, versionID, actor)
	return err
}

// Review reads one coherent snapshot while holding the workflow lock. The
// projection intentionally contains no guardian, phone, email or account data.
func (r *ResultRepository) Review(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) (*model.ResultReview, error) {
	out := &model.ResultReview{Batches: []model.ResultBatch{}, Results: []model.ResultDetails{}, Events: []model.ResultEvent{}, Students: []model.ResultReviewStudent{}}
	rows, err := tx.QueryContext(ctx, `SELECT o.subject_id,s.name,COALESCE(b.status,'missing'),b.submitted_by,b.submitted_at,b.reviewed_by,b.reviewed_at,b.rejection_reason FROM class_subject_offerings o JOIN subjects s ON s.id=o.subject_id LEFT JOIN result_batches b ON b.class_id=o.class_id AND b.academic_session_id=o.academic_session_id AND b.subject_id=o.subject_id AND b.term_id=o.term_id WHERE o.class_id=$1 AND o.academic_session_id=$2 AND o.term_id=$3 AND ($4::uuid='00000000-0000-0000-0000-000000000000' OR o.subject_id=$4) ORDER BY s.name`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		b := model.ResultBatch{ResultPeriod: p}
		if err = rows.Scan(&b.SubjectID, &b.SubjectName, &b.Status, &b.SubmittedBy, &b.SubmittedAt, &b.ReviewedBy, &b.ReviewedAt, &b.RejectionReason); err != nil {
			rows.Close()
			return nil, err
		}
		out.Batches = append(out.Batches, b)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT r.id,u.id,u.full_name,sub.id,sub.name,c.id,c.name,s.id,s.name,t.id,t.name,r.ca_score,r.exam_score,r.total_score,r.grade,r.remark,r.created_at FROM results r JOIN users u ON u.id=r.student_id JOIN subjects sub ON sub.id=r.subject_id JOIN classes c ON c.id=r.class_id JOIN academic_sessions s ON s.id=r.academic_session_id JOIN terms t ON t.id=r.term_id WHERE r.class_id=$1 AND r.academic_session_id=$2 AND r.term_id=$3 AND ($4::uuid='00000000-0000-0000-0000-000000000000' OR r.subject_id=$4) ORDER BY sub.name,u.full_name,u.id`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var v model.ResultDetails
		if err = rows.Scan(&v.ID, &v.Student.ID, &v.Student.Name, &v.Subject.ID, &v.Subject.Name, &v.Class.ID, &v.Class.Name, &v.AcademicSession.ID, &v.AcademicSession.Name, &v.Term.ID, &v.Term.Name, &v.CAScore, &v.ExamScore, &v.TotalScore, &v.Grade, &v.Remark, &v.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		out.Results = append(out.Results, v)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT subject_id,action,actor_id,reason,occurred_at FROM result_batch_events WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND ($4::uuid='00000000-0000-0000-0000-000000000000' OR subject_id=$4) ORDER BY id`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e model.ResultEvent
		if err = rows.Scan(&e.SubjectID, &e.Action, &e.ActorID, &e.Reason, &e.OccurredAt); err != nil {
			rows.Close()
			return nil, err
		}
		out.Events = append(out.Events, e)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT u.id,u.full_name,COALESCE(u.admission_number, '') FROM student_enrollments e JOIN users u ON u.id=e.student_id WHERE e.class_id=$1 AND e.academic_session_id=$2 AND e.term_id=$3 ORDER BY u.full_name,u.id`, p.ClassID, p.AcademicSessionID, p.TermID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var student model.ResultReviewStudent
		if err = rows.Scan(&student.ID, &student.Name, &student.AdmissionNumber); err != nil {
			rows.Close()
			return nil, err
		}
		out.Students = append(out.Students, student)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	pub := &model.ResultPublication{ResultPeriod: model.ResultPeriod{ClassID: p.ClassID, AcademicSessionID: p.AcademicSessionID, TermID: p.TermID}}
	err = tx.QueryRowContext(ctx, `SELECT published_by,published_at FROM class_term_publications WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&pub.PublishedBy, &pub.PublishedAt)
	if err == nil {
		out.Publication = pub
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	return out, nil
}

// ClassResultReview loads one immutable compiled snapshot. The service must
// authorize the actor and ensure this is the version they are allowed to view.
func (r *ResultRepository) ClassResultReview(
	ctx context.Context,
	tx *sql.Tx,
	versionID uuid.UUID,
) (*model.ClassResultReview, error) {
	out := &model.ClassResultReview{
		Students: []model.ClassResultStudent{},
		Subjects: []model.ClassResultSubject{},
		Events:   []model.ClassResultVersionEvent{},
	}
	err := tx.QueryRowContext(ctx, `
		SELECT v.id, v.class_id, v.academic_session_id, v.term_id, v.version_number,
		       v.status, v.compiled_by, v.compiled_at, v.class_teacher_signed_by,
		       v.class_teacher_signed_at, v.admin_approved_by, v.admin_approved_at,
	       COALESCE(v.class_teacher_signer_name_snapshot, class_teacher.full_name, ''),
	       COALESCE(v.administrator_signer_name_snapshot, administrator.full_name, ''),
	       v.class_teacher_signature_object_key,
	       v.administrator_signature_object_key
		FROM class_result_versions v
		LEFT JOIN users class_teacher ON class_teacher.id=v.class_teacher_signed_by
		LEFT JOIN users administrator ON administrator.id=v.admin_approved_by
		WHERE v.id=$1
	`, versionID).Scan(
		&out.Version.ID, &out.Version.ClassID, &out.Version.AcademicSessionID,
		&out.Version.TermID, &out.Version.VersionNumber, &out.Version.Status,
		&out.Version.CompiledBy, &out.Version.CompiledAt,
		&out.Version.ClassTeacherSignedBy, &out.Version.ClassTeacherSignedAt,
		&out.Version.AdminApprovedBy, &out.Version.AdminApprovedAt,
		&out.Version.ClassTeacherSignerName, &out.Version.AdministratorSignerName,
		&out.Version.ClassTeacherSignatureObjectKey,
		&out.Version.AdministratorSignatureObjectKey,
	)
	if err != nil {
		return nil, err
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT crs.student_id, u.full_name, COALESCE(u.admission_number, ''),
		       crs.total_score, crs.average_score,
		       crs.required_subject_ids::text, crs.class_position,
		       crs.rank_cohort_size, crs.class_teacher_remark,
		       crs.administrator_remark, crs.attendance_present,
		       crs.attendance_expected, crs.attendance_recorded_count
		FROM class_result_students crs
		JOIN users u ON u.id=crs.student_id
		WHERE crs.version_id=$1
		ORDER BY crs.class_position, u.full_name, u.id
	`, versionID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var student model.ClassResultStudent
		var requiredSubjectIDs pq.StringArray
		if err = rows.Scan(
			&student.Student.ID, &student.Student.Name,
			&student.AdmissionNumber,
			&student.TotalScore, &student.AverageScore, &requiredSubjectIDs,
			&student.ClassPosition, &student.RankCohortSize,
			&student.ClassTeacherRemark, &student.AdminRemark,
			&student.AttendancePresent, &student.AttendanceExpected,
			&student.AttendanceRecordedCount,
		); err != nil {
			rows.Close()
			return nil, err
		}
		for _, rawID := range requiredSubjectIDs {
			id, parseErr := uuid.Parse(rawID)
			if parseErr != nil {
				rows.Close()
				return nil, parseErr
			}
			student.RequiredSubjectIDs = append(student.RequiredSubjectIDs, id)
		}
		out.Students = append(out.Students, student)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}

	rows, err = tx.QueryContext(ctx, `
		SELECT crs.student_id, u.full_name, crs.subject_id, s.name,
		       crs.ca_score, crs.exam_score, crs.total_score, crs.grade
		FROM class_result_subjects crs
		JOIN users u ON u.id=crs.student_id
		JOIN subjects s ON s.id=crs.subject_id
		WHERE crs.version_id=$1
		ORDER BY u.full_name, u.id, s.name, s.id
	`, versionID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var subject model.ClassResultSubject
		if err = rows.Scan(
			&subject.Student.ID, &subject.Student.Name,
			&subject.Subject.ID, &subject.Subject.Name,
			&subject.CAScore, &subject.ExamScore,
			&subject.TotalScore, &subject.Grade,
		); err != nil {
			rows.Close()
			return nil, err
		}
		out.Subjects = append(out.Subjects, subject)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}

	rows, err = tx.QueryContext(ctx, `
		SELECT action, actor_id, reason, occurred_at
		FROM class_result_version_events
		WHERE version_id=$1
		ORDER BY id
	`, versionID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var event model.ClassResultVersionEvent
		if err = rows.Scan(
			&event.Action, &event.ActorID, &event.Reason, &event.OccurredAt,
		); err != nil {
			rows.Close()
			return nil, err
		}
		out.Events = append(out.Events, event)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	return out, nil
}

// LatestClassResultReview returns the latest existing compiled snapshot for a
// class-term. The service must authorize the actor before calling it.
func (r *ResultRepository) LatestClassResultReview(
	ctx context.Context,
	tx *sql.Tx,
	p model.ResultPeriod,
) (*model.ClassResultReview, error) {
	var versionID uuid.UUID
	err := tx.QueryRowContext(ctx, `
		SELECT id
		FROM class_result_versions
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		ORDER BY version_number DESC
		LIMIT 1
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&versionID)
	if err != nil {
		return nil, err
	}
	return r.ClassResultReview(ctx, tx, versionID)
}
