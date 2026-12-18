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

var ErrResultWorkflowConflict = errors.New("result workflow conflict")
var ErrResultWorkflowForbidden = errors.New("result workflow access forbidden")

func (r *ResultRepository) BeginWorkflow(ctx context.Context) (*sql.Tx, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(6006001)`); err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

// Authorization is rechecked inside the transaction, before exposing resources.
func (r *ResultRepository) AuthorizeWorkflow(ctx context.Context, tx *sql.Tx, actor uuid.UUID, p model.ResultPeriod, role model.Role) error {
	var allowed bool
	err := tx.QueryRowContext(ctx, `SELECT is_active AND role=$2 FROM users WHERE id=$1 FOR SHARE`, actor, role).Scan(&allowed)
	if errors.Is(err, sql.ErrNoRows) || err == nil && !allowed {
		return ErrResultWorkflowForbidden
	}
	if err != nil {
		return err
	}
	if role == model.RoleTeacher && p.SubjectID != uuid.Nil {
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM teacher_subject_assignments WHERE teacher_id=$1 AND class_id=$2 AND academic_session_id=$3 AND subject_id=$4 AND term_id=$5)`, actor, p.ClassID, p.AcademicSessionID, p.SubjectID, p.TermID).Scan(&allowed)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrResultWorkflowForbidden
		}
	}
	return nil
}
func (r *ResultRepository) ValidatePeriod(ctx context.Context, tx *sql.Tx, p model.ResultPeriod, withSubject bool) error {
	var exists bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM terms t JOIN classes c ON c.id=$1 WHERE t.id=$3 AND t.academic_session_id=$2)`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&exists)
	if err != nil {
		return err
	}
	if !exists {
		return fmt.Errorf("%w: class or session/term not found", ErrResultWorkflowConflict)
	}
	if withSubject {
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM class_subject_offerings WHERE class_id=$1 AND academic_session_id=$2 AND subject_id=$3 AND term_id=$4)`, p.ClassID, p.AcademicSessionID, p.SubjectID, p.TermID).Scan(&exists)
		if err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("%w: subject is not offered by this class/session", ErrResultWorkflowConflict)
		}
	}
	return nil
}
func (r *ResultRepository) ensureEditable(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) error {
	var published bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM class_term_publications WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3)`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&published); err != nil {
		return err
	}
	if published {
		return fmt.Errorf("%w: class-term is published", ErrResultWorkflowConflict)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO result_batches(class_id,academic_session_id,term_id,subject_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID); err != nil {
		return err
	}
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM result_batches WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4 FOR UPDATE`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID).Scan(&status); err != nil {
		return err
	}
	if status != "draft" && status != "rejected" {
		return fmt.Errorf("%w: batch is %s and locked", ErrResultWorkflowConflict, status)
	}
	return nil
}
func (r *ResultRepository) SaveDraft(ctx context.Context, tx *sql.Tx, actor uuid.UUID, result *model.Result, edit bool) error {
	var err error
	p := model.ResultPeriod{ClassID: result.ClassID, AcademicSessionID: result.AcademicSessionID, TermID: result.TermID, SubjectID: result.SubjectID}
	if err = r.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleTeacher); err != nil {
		return err
	}
	if err = r.ValidatePeriod(ctx, tx, p, true); err != nil {
		return err
	}
	if err = r.ensureEditable(ctx, tx, p); err != nil {
		return err
	}
	var enrolled bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM student_enrollments e JOIN users u ON u.id=e.student_id WHERE student_id=$1 AND class_id=$2 AND academic_session_id=$3 AND e.term_id=$4 AND u.role='STUDENT')`, result.StudentID, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&enrolled); err != nil {
		return err
	}
	if !enrolled {
		return fmt.Errorf("%w: student is not enrolled", ErrResultWorkflowConflict)
	}
	if edit {
		err = tx.QueryRowContext(ctx, `UPDATE results SET ca_score=$7,exam_score=$8,total_score=$9,grade=$10,remark=$11,updated_at=now() WHERE id=$1 AND student_id=$2 AND subject_id=$3 AND class_id=$4 AND academic_session_id=$5 AND term_id=$6 RETURNING created_at,updated_at`, result.ID, result.StudentID, result.SubjectID, result.ClassID, result.AcademicSessionID, result.TermID, result.CAScore, result.ExamScore, result.TotalScore, result.Grade, result.Remark).Scan(&result.CreatedAt, &result.UpdatedAt)
	} else {
		err = tx.QueryRowContext(ctx, `INSERT INTO results(id,student_id,subject_id,class_id,academic_session_id,term_id,ca_score,exam_score,total_score,grade,remark) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING created_at,updated_at`, result.ID, result.StudentID, result.SubjectID, result.ClassID, result.AcademicSessionID, result.TermID, result.CAScore, result.ExamScore, result.TotalScore, result.Grade, result.Remark).Scan(&result.CreatedAt, &result.UpdatedAt)
	}
	if err != nil {
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.Constraint == "unique_student_result" {
			return ErrDuplicateResult
		}
		return err
	}
	if _, err = tx.ExecContext(ctx, `
		WITH invalidated AS (
			UPDATE class_result_versions
			SET status='superseded'
			WHERE class_id=$1
			  AND academic_session_id=$2
			  AND term_id=$3
			  AND status IN ('compiled', 'class_teacher_signed', 'returned', 'admin_approved')
			RETURNING id
		)
		INSERT INTO class_result_version_events(version_id, action, actor_id, reason)
		SELECT id, 'superseded', $4, 'subject score changed after class-result compilation'
		FROM invalidated
	`, p.ClassID, p.AcademicSessionID, p.TermID, actor); err != nil {
		return err
	}
	return nil
}

// Completeness includes every enrollment, including inactive accounts. No score
// is dropped because the student's login has been disabled.
func (r *ResultRepository) MissingResults(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT u.full_name || ' (' || e.student_id::text || ')' FROM student_enrollments e JOIN users u ON u.id=e.student_id
 WHERE e.class_id=$1 AND e.academic_session_id=$2 AND e.term_id=$3 AND NOT EXISTS(SELECT 1 FROM results r WHERE r.student_id=e.student_id AND r.class_id=e.class_id AND r.academic_session_id=e.academic_session_id AND r.term_id=$3 AND r.subject_id=$4) ORDER BY u.full_name,e.student_id`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	missing := []string{}
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			return nil, err
		}
		missing = append(missing, name)
	}
	return missing, rows.Err()
}
func (r *ResultRepository) requireComplete(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) error {
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM student_enrollments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		return fmt.Errorf("%w: class has no enrolled students", ErrResultWorkflowConflict)
	}
	missing, err := r.MissingResults(ctx, tx, p)
	if err != nil {
		return err
	}
	if len(missing) > 0 {
		return fmt.Errorf("%w: missing results for %s", ErrResultWorkflowConflict, strings.Join(missing, ", "))
	}
	return nil
}

// CompileClassResult persists a complete score snapshot for a class term.
// The caller must hold the result workflow transaction/advisory lock.
func (r *ResultRepository) CompileClassResult(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	p model.ResultPeriod,
) (*model.ClassResultVersion, error) {
	return r.compileClassResult(ctx, tx, actor, p, uuid.Nil)
}

// CompileClassResultAfterSubmission attempts automatic compilation in the
// same transaction as a Subject Teacher submission. It returns (nil, nil)
// until all required batches are submitted and complete. The caller must
// hold the result workflow transaction/advisory lock.
func (r *ResultRepository) CompileClassResultAfterSubmission(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	p model.ResultPeriod,
) (*model.ClassResultVersion, error) {
	if p.ClassID == uuid.Nil || p.AcademicSessionID == uuid.Nil || p.TermID == uuid.Nil || p.SubjectID == uuid.Nil {
		return nil, fmt.Errorf("%w: complete subject submission period is required", ErrResultWorkflowConflict)
	}

	var authorized bool
	err := tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM users u
			JOIN teacher_subject_assignments a
			  ON a.teacher_id=u.id
			 AND a.class_id=$2
			 AND a.academic_session_id=$3
			 AND a.term_id=$4
			 AND a.subject_id=$5
			JOIN result_batches b
			  ON b.class_id=$2
			 AND b.academic_session_id=$3
			 AND b.term_id=$4
			 AND b.subject_id=$5
			WHERE u.id=$1 AND u.is_active AND u.role='TEACHER'
			  AND b.status='submitted' AND b.submitted_by=$1
		)
	`, actor, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID).Scan(&authorized)
	if err != nil {
		return nil, err
	}
	if !authorized {
		return nil, ErrResultWorkflowForbidden
	}

	var published bool
	if err = tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM class_term_publications
			WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		)
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&published); err != nil {
		return nil, err
	}
	if published {
		return nil, fmt.Errorf("%w: published class results cannot be recompiled", ErrResultWorkflowConflict)
	}

	// Repeated submissions or retries must not create another version. A
	// returned or superseded version may be replaced only after every batch
	// has been resubmitted.
	var latestStatus string
	err = tx.QueryRowContext(ctx, `
		SELECT status
		FROM class_result_versions
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		ORDER BY version_number DESC
		LIMIT 1
		FOR UPDATE
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&latestStatus)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if err == nil && latestStatus != "returned" && latestStatus != "superseded" {
		return nil, nil
	}

	var pending int
	if err = tx.QueryRowContext(ctx, `
		SELECT count(*)
		FROM class_subject_offerings o
		LEFT JOIN result_batches b
		  ON b.class_id=o.class_id
		 AND b.academic_session_id=o.academic_session_id
		 AND b.term_id=o.term_id
		 AND b.subject_id=o.subject_id
		WHERE o.class_id=$1 AND o.academic_session_id=$2 AND o.term_id=$3
		  AND COALESCE(b.status, 'missing') NOT IN ('submitted', 'approved')
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&pending); err != nil {
		return nil, err
	}
	if pending > 0 {
		return nil, nil
	}

	classPeriod := p
	classPeriod.SubjectID = uuid.Nil
	return r.compileClassResult(ctx, tx, actor, classPeriod, p.SubjectID)
}

func (r *ResultRepository) compileClassResult(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	p model.ResultPeriod,
	automaticSubjectID uuid.UUID,
) (*model.ClassResultVersion, error) {
	if p.SubjectID != uuid.Nil {
		return nil, fmt.Errorf("%w: class compilation requires the whole class-term", ErrResultWorkflowConflict)
	}
	if err := r.ValidatePeriod(ctx, tx, p, false); err != nil {
		return nil, err
	}

	var allowed bool
	var err error
	if automaticSubjectID == uuid.Nil {
		err = tx.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1
				FROM users u
				JOIN class_teacher_assignments a
				  ON a.teacher_id=u.id
				WHERE u.id=$1 AND u.is_active AND u.role='TEACHER'
				  AND a.class_id=$2
				  AND a.academic_session_id=$3
				  AND a.term_id=$4
			)
		`, actor, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&allowed)
	} else {
		// This internal path is reachable only after the same actor's complete
		// subject batch was transitioned to SUBMITTED in this transaction.
		err = tx.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1
				FROM users u
				JOIN teacher_subject_assignments a
				  ON a.teacher_id=u.id
				 AND a.class_id=$2
				 AND a.academic_session_id=$3
				 AND a.term_id=$4
				 AND a.subject_id=$5
			WHERE u.id=$1 AND u.is_active AND u.role='TEACHER'
			)
		`, actor, p.ClassID, p.AcademicSessionID, p.TermID, automaticSubjectID).Scan(&allowed)
	}
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrResultWorkflowForbidden
	}

	var studentCount, subjectCount int
	if err = tx.QueryRowContext(ctx, `
		SELECT count(*) FROM student_enrollments
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&studentCount); err != nil {
		return nil, err
	}
	if studentCount == 0 {
		return nil, fmt.Errorf("%w: class has no enrolled students", ErrResultWorkflowConflict)
	}
	if err = tx.QueryRowContext(ctx, `
		SELECT count(*) FROM class_subject_offerings
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&subjectCount); err != nil {
		return nil, err
	}
	if subjectCount == 0 {
		return nil, fmt.Errorf("%w: class has no required subject offerings", ErrResultWorkflowConflict)
	}
	var published bool
	if err = tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM class_term_publications
			WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		)
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&published); err != nil {
		return nil, err
	}
	if published {
		return nil, fmt.Errorf("%w: published class results cannot be recompiled", ErrResultWorkflowConflict)
	}

	var unconfiguredResults bool
	if err = tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM results r
			WHERE r.class_id=$1 AND r.academic_session_id=$2 AND r.term_id=$3
			  AND NOT EXISTS (
				  SELECT 1 FROM class_subject_offerings o
				  WHERE o.class_id=r.class_id
					AND o.academic_session_id=r.academic_session_id
					AND o.term_id=r.term_id
					AND o.subject_id=r.subject_id
			  )
		)
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&unconfiguredResults); err != nil {
		return nil, err
	}
	if unconfiguredResults {
		return nil, fmt.Errorf("%w: recorded results contain subjects outside the required offerings", ErrResultWorkflowConflict)
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT o.subject_id, s.name, COALESCE(b.status, 'missing')
		FROM class_subject_offerings o
		JOIN subjects s ON s.id=o.subject_id
		LEFT JOIN result_batches b
		  ON b.class_id=o.class_id
		 AND b.academic_session_id=o.academic_session_id
		 AND b.term_id=o.term_id
		 AND b.subject_id=o.subject_id
		WHERE o.class_id=$1 AND o.academic_session_id=$2 AND o.term_id=$3
		ORDER BY s.name, o.subject_id
	`, p.ClassID, p.AcademicSessionID, p.TermID)
	if err != nil {
		return nil, err
	}
	type requiredSubject struct {
		id     uuid.UUID
		name   string
		status string
	}
	subjects := make([]requiredSubject, 0, subjectCount)
	for rows.Next() {
		var subject requiredSubject
		if err = rows.Scan(&subject.id, &subject.name, &subject.status); err != nil {
			rows.Close()
			return nil, err
		}
		subjects = append(subjects, subject)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}

	for _, subject := range subjects {
		if subject.status != "submitted" && subject.status != "approved" {
			return nil, fmt.Errorf(
				"%w: %s batch is %s; every required subject must be submitted",
				ErrResultWorkflowConflict, subject.name, subject.status,
			)
		}
		p.SubjectID = subject.id
		if err = r.requireComplete(ctx, tx, p); err != nil {
			return nil, fmt.Errorf("%s: %w", subject.name, err)
		}
	}
	p.SubjectID = uuid.Nil

	var previousStatus string
	err = tx.QueryRowContext(ctx, `
		SELECT status FROM class_result_versions
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		ORDER BY version_number DESC LIMIT 1 FOR UPDATE
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&previousStatus)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if err == nil && previousStatus != "returned" && previousStatus != "superseded" {
		return nil, fmt.Errorf("%w: the latest class-result version is not ready for recompilation", ErrResultWorkflowConflict)
	}

	version := &model.ClassResultVersion{
		ClassID:           p.ClassID,
		AcademicSessionID: p.AcademicSessionID,
		TermID:            p.TermID,
		CompiledBy:        actor,
	}
	if err = tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(version_number), 0) + 1
		FROM class_result_versions
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&version.VersionNumber); err != nil {
		return nil, err
	}
	version.Status = "compiled"
	err = tx.QueryRowContext(ctx, `
		INSERT INTO class_result_versions
			(class_id, academic_session_id, term_id, version_number, status, compiled_by)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, compiled_at
	`, p.ClassID, p.AcademicSessionID, p.TermID, version.VersionNumber, version.Status, actor).
		Scan(&version.ID, &version.CompiledAt)
	if err != nil {
		return nil, err
	}

	_, err = tx.ExecContext(ctx, `
		WITH attendance_totals AS (
			SELECT a.student_id,
			       COUNT(*) FILTER (WHERE a.status='PRESENT')::INTEGER AS attendance_present,
			       COUNT(*)::INTEGER AS attendance_recorded_count
			FROM attendance a
			WHERE a.class_id=$2
			  AND a.academic_session_id=$3
			  AND a.term_id=$4
			GROUP BY a.student_id
		), student_totals AS (
			SELECT e.student_id,
			       SUM(r.total_score) AS total_score,
			       ROUND(AVG(r.total_score), 2) AS average_score,
			       ARRAY_AGG(o.subject_id ORDER BY o.subject_id) AS required_subject_ids,
			       COALESCE(a.attendance_present, 0)::INTEGER AS attendance_present,
			       COALESCE(a.attendance_recorded_count, 0)::INTEGER AS attendance_recorded_count
			FROM student_enrollments e
			CROSS JOIN class_subject_offerings o
			JOIN results r
			  ON r.student_id=e.student_id
			 AND r.class_id=e.class_id
			 AND r.academic_session_id=e.academic_session_id
			 AND r.term_id=e.term_id
			 AND r.subject_id=o.subject_id
			LEFT JOIN attendance_totals a ON a.student_id=e.student_id
			WHERE e.class_id=$2 AND e.academic_session_id=$3 AND e.term_id=$4
			  AND o.class_id=$2 AND o.academic_session_id=$3 AND o.term_id=$4
			GROUP BY e.student_id, a.attendance_present, a.attendance_recorded_count
		)
		INSERT INTO class_result_students
			(version_id, student_id, total_score, average_score,
			 required_subject_ids, class_position, rank_cohort_size,
			 attendance_present, attendance_recorded_count)
		SELECT $1, student_id, total_score, average_score, required_subject_ids,
		       RANK() OVER (ORDER BY average_score DESC)::INTEGER,
		       COUNT(*) OVER ()::INTEGER,
		       attendance_present, attendance_recorded_count
		FROM student_totals
	`, version.ID, p.ClassID, p.AcademicSessionID, p.TermID)
	if err != nil {
		return nil, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_subjects
			(version_id, student_id, subject_id, subject_name,
			 ca_score, exam_score, total_score, grade)
		SELECT $1, r.student_id, r.subject_id, s.name,
		       r.ca_score, r.exam_score, r.total_score, r.grade
		FROM results r
		JOIN class_subject_offerings o
		  ON o.class_id=r.class_id
		 AND o.academic_session_id=r.academic_session_id
		 AND o.term_id=r.term_id
		 AND o.subject_id=r.subject_id
		JOIN subjects s ON s.id=r.subject_id
		WHERE r.class_id=$2 AND r.academic_session_id=$3 AND r.term_id=$4
	`, version.ID, p.ClassID, p.AcademicSessionID, p.TermID)
	if err != nil {
		return nil, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id)
		VALUES ($1, 'compiled', $2)
	`, version.ID, actor)
	if err != nil {
		return nil, err
	}
	return version, nil
}

func (r *ResultRepository) requireClassResultRemarks(
	ctx context.Context,
	tx *sql.Tx,
	versionID uuid.UUID,
	role model.Role,
) error {
	if role != model.RoleTeacher && role != model.RoleAdmin {
		return ErrResultWorkflowForbidden
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT CASE WHEN $2::text='TEACHER'
		            THEN class_teacher_remark
		            ELSE administrator_remark END
		FROM class_result_students
		WHERE version_id=$1
	`, versionID, role)
	if err != nil {
		return err
	}
	defer rows.Close()

	count := 0
	for rows.Next() {
		var remark string
		if err := rows.Scan(&remark); err != nil {
			return err
		}
		if strings.TrimSpace(remark) == "" {
			return fmt.Errorf(
				"%w: save an individual remark for every student before signing or approval",
				ErrResultWorkflowConflict,
			)
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if count == 0 {
		return fmt.Errorf(
			"%w: a class-result version without students cannot be signed or approved",
			ErrResultWorkflowConflict,
		)
	}
	return nil
}

// SignClassResult records the Class Teacher's sign-off and forwards the
// compiled version to the Administrator review stage.
func (r *ResultRepository) SignClassResult(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	versionID uuid.UUID,
	signatureObjectKeys ...*string,
) (*model.ClassResultVersion, error) {
	if tx == nil || actor == uuid.Nil || versionID == uuid.Nil {
		return nil, fmt.Errorf("invalid class result signing request")
	}
	version := &model.ClassResultVersion{}
	err := tx.QueryRowContext(ctx, `
		SELECT id, class_id, academic_session_id, term_id, version_number, status
		FROM class_result_versions
		WHERE id=$1
		FOR UPDATE
	`, versionID).Scan(
		&version.ID, &version.ClassID, &version.AcademicSessionID,
		&version.TermID, &version.VersionNumber, &version.Status,
	)
	if err != nil {
		return nil, err
	}
	if version.Status != "compiled" {
		return nil, fmt.Errorf("%w: only a compiled class result can be signed", ErrResultWorkflowConflict)
	}
	var latest bool
	if err = tx.QueryRowContext(ctx, `
		SELECT NOT EXISTS (
			SELECT 1 FROM class_result_versions newer
			WHERE newer.class_id=$1
			  AND newer.academic_session_id=$2
			  AND newer.term_id=$3
			  AND newer.version_number>$4
		)
	`, version.ClassID, version.AcademicSessionID,
		version.TermID, version.VersionNumber).Scan(&latest); err != nil {
		return nil, err
	}
	if !latest {
		return nil, fmt.Errorf(
			"%w: only the latest class-result version can be signed",
			ErrResultWorkflowConflict,
		)
	}
	if err = r.requireClassResultRemarks(
		ctx, tx, versionID, model.RoleTeacher,
	); err != nil {
		return nil, err
	}

	var signatureObjectKey *string
	if len(signatureObjectKeys) > 0 {
		signatureObjectKey = signatureObjectKeys[0]
	}
	version.Status = "class_teacher_signed"
	err = tx.QueryRowContext(ctx, `
		UPDATE class_result_versions
		SET status='class_teacher_signed',
		    class_teacher_signed_by=$2,
		    class_teacher_signed_at=clock_timestamp(),
		    class_teacher_signature_object_key=$3,
		    class_teacher_signer_name_snapshot=(
		        SELECT full_name FROM users WHERE id=$2
		    )
		WHERE id=$1 AND status='compiled'
		RETURNING class_teacher_signed_by, class_teacher_signed_at,
		          class_teacher_signature_object_key,
		          class_teacher_signer_name_snapshot
	`, versionID, actor, signatureObjectKey).Scan(
		&version.ClassTeacherSignedBy, &version.ClassTeacherSignedAt,
		&version.ClassTeacherSignatureObjectKey,
		&version.ClassTeacherSignerName,
	)
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id)
		VALUES ($1, 'class_teacher_signed', $2)
	`, versionID, actor); err != nil {
		return nil, err
	}
	return version, nil
}

// ApproveClassResult records the Administrator's signature on the latest
// version that has been signed by its Class Teacher.
func (r *ResultRepository) ApproveClassResult(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	versionID uuid.UUID,
	signatureObjectKeys ...*string,
) (*model.ClassResultVersion, error) {
	if tx == nil || actor == uuid.Nil || versionID == uuid.Nil {
		return nil, fmt.Errorf("invalid class result approval request")
	}
	version := &model.ClassResultVersion{}
	var classTeacherSignedBy *uuid.UUID
	err := tx.QueryRowContext(ctx, `
		SELECT id, class_id, academic_session_id, term_id, version_number,
		       status, class_teacher_signed_by
		FROM class_result_versions
		WHERE id=$1
		FOR UPDATE
	`, versionID).Scan(
		&version.ID, &version.ClassID, &version.AcademicSessionID,
		&version.TermID, &version.VersionNumber, &version.Status,
		&classTeacherSignedBy,
	)
	if err != nil {
		return nil, err
	}
	if version.Status != "class_teacher_signed" || classTeacherSignedBy == nil {
		return nil, fmt.Errorf("%w: only a Class Teacher-signed version can be approved", ErrResultWorkflowConflict)
	}

	var latest bool
	if err = tx.QueryRowContext(ctx, `
		SELECT NOT EXISTS (
			SELECT 1 FROM class_result_versions newer
			WHERE newer.class_id=$1
			  AND newer.academic_session_id=$2
			  AND newer.term_id=$3
			  AND newer.version_number>$4
		)
	`, version.ClassID, version.AcademicSessionID, version.TermID, version.VersionNumber).Scan(&latest); err != nil {
		return nil, err
	}
	if !latest {
		return nil, fmt.Errorf("%w: only the latest class-result version can be approved", ErrResultWorkflowConflict)
	}
	if err = r.requireClassResultRemarks(
		ctx, tx, versionID, model.RoleTeacher,
	); err != nil {
		return nil, err
	}
	if err = r.requireClassResultRemarks(
		ctx, tx, versionID, model.RoleAdmin,
	); err != nil {
		return nil, err
	}

	var signatureObjectKey *string
	if len(signatureObjectKeys) > 0 {
		signatureObjectKey = signatureObjectKeys[0]
	}
	version.Status = "admin_approved"
	err = tx.QueryRowContext(ctx, `
		UPDATE class_result_versions
		SET status='admin_approved',
		    admin_approved_by=$2,
		    admin_approved_at=clock_timestamp(),
		    administrator_signature_object_key=$3,
		    administrator_signer_name_snapshot=(
		        SELECT full_name FROM users WHERE id=$2
		    )
		WHERE id=$1 AND status='class_teacher_signed'
		RETURNING admin_approved_by, admin_approved_at,
		          administrator_signature_object_key,
		          administrator_signer_name_snapshot
	`, versionID, actor, signatureObjectKey).Scan(
		&version.AdminApprovedBy, &version.AdminApprovedAt,
		&version.AdministratorSignatureObjectKey,
		&version.AdministratorSignerName,
	)
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id)
		VALUES ($1, 'admin_approved', $2)
	`, versionID, actor); err != nil {
		return nil, err
	}
	return version, nil
}

// ReturnClassResult sends a compiled or Class Teacher-signed version back for correction.
func (r *ResultRepository) ReturnClassResult(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	versionID uuid.UUID,
	reason string,
	subjectIDs ...uuid.UUID,
) (*model.ClassResultVersion, error) {
	reason = strings.TrimSpace(reason)
	if tx == nil || actor == uuid.Nil || versionID == uuid.Nil || reason == "" || len(reason) > 2000 {
		return nil, fmt.Errorf("invalid class result return request")
	}
	if len(subjectIDs) == 0 {
		return nil, fmt.Errorf("%w: select at least one subject", ErrResultWorkflowConflict)
	}
	selected := make([]string, 0, len(subjectIDs))
	seen := make(map[uuid.UUID]bool, len(subjectIDs))
	for _, id := range subjectIDs {
		if id == uuid.Nil || seen[id] {
			return nil, fmt.Errorf("%w: invalid or duplicate selected subject", ErrResultWorkflowConflict)
		}
		seen[id] = true
		selected = append(selected, id.String())
	}
	version := &model.ClassResultVersion{}
	err := tx.QueryRowContext(ctx, `
		SELECT id, class_id, academic_session_id, term_id, version_number, status
		FROM class_result_versions
		WHERE id=$1
		FOR UPDATE
	`, versionID).Scan(
		&version.ID, &version.ClassID, &version.AcademicSessionID,
		&version.TermID, &version.VersionNumber, &version.Status,
	)
	if err != nil {
		return nil, err
	}
	if version.Status != "compiled" && version.Status != "class_teacher_signed" {
		return nil, fmt.Errorf("%w: only a compiled or Class Teacher-signed version can be returned", ErrResultWorkflowConflict)
	}
	var eligible bool
	if err = tx.QueryRowContext(ctx, `
		SELECT NOT EXISTS (
			SELECT 1 FROM class_term_publications
			WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		) AND NOT EXISTS (
			SELECT 1 FROM class_result_versions
			WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
			  AND version_number>$4
		)
	`, version.ClassID, version.AcademicSessionID, version.TermID,
		version.VersionNumber).Scan(&eligible); err != nil {
		return nil, err
	}
	if !eligible {
		return nil, fmt.Errorf("%w: only the latest unpublished version can be returned", ErrResultWorkflowConflict)
	}
	var selectedCount int
	if err = tx.QueryRowContext(ctx, `
		SELECT count(*)
		FROM result_batches b
		JOIN class_subject_offerings o
		  ON o.class_id=b.class_id
		 AND o.academic_session_id=b.academic_session_id
		 AND o.term_id=b.term_id
		 AND o.subject_id=b.subject_id
		WHERE b.class_id=$1 AND b.academic_session_id=$2 AND b.term_id=$3
		  AND b.subject_id=ANY($4::uuid[])
		  AND b.status IN ('submitted', 'approved')
		  AND EXISTS (
			  SELECT 1 FROM class_result_subjects s
			  WHERE s.version_id=$5 AND s.subject_id=b.subject_id
		  )
	`, version.ClassID, version.AcademicSessionID, version.TermID,
		pq.Array(selected), versionID).Scan(&selectedCount); err != nil {
		return nil, err
	}
	if selectedCount != len(selected) {
		return nil, fmt.Errorf("%w: every selected subject must belong to this version and have a submitted batch", ErrResultWorkflowConflict)
	}

	version.Status = "returned"
	if _, err = tx.ExecContext(ctx, `
		UPDATE class_result_versions
		SET status='returned'
		WHERE id=$1 AND status IN ('compiled', 'class_teacher_signed')
	`, versionID); err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id, reason)
		VALUES ($1, 'returned', $2, $3)
	`, versionID, actor, reason+"\nSelected subject IDs: "+strings.Join(selected, ", ")); err != nil {
		return nil, err
	}
	// Reopen only selected batches. Preserve all unaffected batch metadata.
	// The caller holds BeginWorkflow's advisory lock until commit.
	if _, err = tx.ExecContext(ctx, `
		WITH returned_batches AS (
			UPDATE result_batches
			SET status='rejected', reviewed_by=$4, reviewed_at=clock_timestamp(),
			    rejection_reason=$5
			WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
			  AND status IN ('submitted', 'approved')
			  AND subject_id=ANY($6::uuid[])
			RETURNING class_id, academic_session_id, term_id, subject_id
		)
		INSERT INTO result_batch_events
			(class_id, academic_session_id, term_id, subject_id, action, actor_id, reason)
		SELECT class_id, academic_session_id, term_id, subject_id,
		       'rejected', $4, $5
		FROM returned_batches
	`, version.ClassID, version.AcademicSessionID, version.TermID, actor, reason,
		pq.Array(selected)); err != nil {
		return nil, err
	}
	return version, nil
}

func (r *ResultRepository) Transition(ctx context.Context, tx *sql.Tx, actor uuid.UUID, p model.ResultPeriod, action, reason string) error {
	var err error
	role := model.RoleAdmin
	if action == "submitted" {
		var unconfigured bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM results r WHERE r.class_id=$1 AND r.academic_session_id=$2 AND r.term_id=$3 AND NOT EXISTS(SELECT 1 FROM class_subject_offerings o WHERE o.class_id=r.class_id AND o.academic_session_id=r.academic_session_id AND o.subject_id=r.subject_id AND o.term_id=r.term_id))`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&unconfigured); err != nil {
			return err
		}
		if unconfigured {
			return fmt.Errorf("%w: configure all legacy result subjects for this class/session before first submission", ErrResultWorkflowConflict)
		}
		role = model.RoleTeacher
	}
	if err = r.AuthorizeWorkflow(ctx, tx, actor, p, role); err != nil {
		return err
	}
	if err = r.ValidatePeriod(ctx, tx, p, true); err != nil {
		return err
	}
	var published bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM class_term_publications WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3)`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&published); err != nil {
		return err
	}
	if published {
		return fmt.Errorf("%w: class-term is published", ErrResultWorkflowConflict)
	}
	var status string
	err = tx.QueryRowContext(ctx, `SELECT status FROM result_batches WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4 FOR UPDATE`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: no draft batch exists", ErrResultWorkflowConflict)
	}
	if err != nil {
		return err
	}
	if action == "submitted" {
		if status != "draft" && status != "rejected" {
			return fmt.Errorf("%w: only draft or rejected batches can be submitted", ErrResultWorkflowConflict)
		}
		if err = r.requireComplete(ctx, tx, p); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE result_batches SET status='submitted',submitted_by=$5,submitted_at=clock_timestamp(),reviewed_by=NULL,reviewed_at=NULL,rejection_reason=NULL WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID, actor)
	} else {
		if status != "submitted" {
			return fmt.Errorf("%w: only submitted batches can be reviewed", ErrResultWorkflowConflict)
		}
		if action == "approved" {
			if err = r.requireComplete(ctx, tx, p); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE result_batches SET status=$5,reviewed_by=$6,reviewed_at=clock_timestamp(),rejection_reason=NULLIF($7,'') WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID, action, actor, reason)
	}
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO result_batch_events(class_id,academic_session_id,term_id,subject_id,action,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,NULLIF($7,''))`, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID, action, actor, reason); err != nil {
		return err
	}
	if action == "rejected" {
		if _, err = tx.ExecContext(ctx, `
			WITH invalidated AS (
				UPDATE class_result_versions
				SET status='superseded'
				WHERE class_id=$1
				  AND academic_session_id=$2
				  AND term_id=$3
				  AND status IN ('compiled', 'class_teacher_signed', 'returned', 'admin_approved')
				RETURNING id
			)
			INSERT INTO class_result_version_events(version_id, action, actor_id, reason)
			SELECT id, 'superseded', $4,
			       concat('subject batch ', $5::text, ' rejected: ', $6)
			FROM invalidated
		`, p.ClassID, p.AcademicSessionID, p.TermID, actor, p.SubjectID, reason); err != nil {
			return err
		}
	}
	return nil
}
func (r *ResultRepository) Publish(ctx context.Context, tx *sql.Tx, actor uuid.UUID, p model.ResultPeriod) (*model.ResultPublication, error) {
	var err error
	if err = r.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleAdmin); err != nil {
		return nil, err
	}
	if err = r.ValidatePeriod(ctx, tx, p, false); err != nil {
		return nil, err
	}
	var versionID uuid.UUID
	var versionStatus string
	err = tx.QueryRowContext(ctx, `
		SELECT id, status
		FROM class_result_versions
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		ORDER BY version_number DESC
		LIMIT 1
		FOR UPDATE
	`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&versionID, &versionStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: no compiled class-result version exists", ErrResultWorkflowConflict)
	}
	if err != nil {
		return nil, err
	}
	if versionStatus != "admin_approved" {
		return nil, fmt.Errorf("%w: the latest class-result version is not approved by an Administrator", ErrResultWorkflowConflict)
	}
	p.SubjectID = uuid.Nil
	publication := &model.ResultPublication{
		ResultPeriod:    p,
		ResultVersionID: &versionID,
		PublishedBy:     actor,
	}
	err = tx.QueryRowContext(ctx, `
		INSERT INTO class_term_publications
			(class_id, academic_session_id, term_id, result_version_id, published_by)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING published_at
	`, p.ClassID, p.AcademicSessionID, p.TermID, versionID, actor).Scan(&publication.PublishedAt)
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO class_result_version_events(version_id, action, actor_id)
		VALUES ($1, 'published', $2)
	`, versionID, actor); err != nil {
		return nil, err
	}
	return publication, nil
}

func (r *ResultRepository) ValidateOfferingPeriod(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) error {
	var exists bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM classes c JOIN terms t ON t.id=$3 WHERE c.id=$1 AND t.academic_session_id=$2)`, p.ClassID, p.AcademicSessionID, p.TermID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ResultRepository) ValidateActiveEnrollmentPeriod(
	ctx context.Context,
	tx *sql.Tx,
	p model.ResultPeriod,
) error {
	var active bool

	err := tx.QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM academic_sessions s
			JOIN terms t
				ON t.academic_session_id = s.id
			WHERE s.id = $1
			  AND t.id = $2
			  AND s.is_active = TRUE
			  AND t.is_active = TRUE
		)
	`, p.AcademicSessionID, p.TermID).Scan(&active)

	if err != nil {
		return err
	}

	if !active {
		return fmt.Errorf(
			"%w: enrollment changes are allowed only in the active academic session and term",
			ErrResultWorkflowConflict,
		)
	}

	return nil
}

func (r *ResultRepository) Offerings(ctx context.Context, tx *sql.Tx, p model.ResultPeriod) ([]model.EntityReference, error) {
	rows, err := tx.QueryContext(ctx, `SELECT s.id,s.name FROM class_subject_offerings o JOIN subjects s ON s.id=o.subject_id WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 ORDER BY s.name`, p.ClassID, p.AcademicSessionID, p.TermID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.EntityReference{}
	for rows.Next() {
		var s model.EntityReference
		if err = rows.Scan(&s.ID, &s.Name); err != nil {
			return nil, err
		}
		list = append(list, s)
	}
	return list, rows.Err()
}
func (r *ResultRepository) ChangeOffering(ctx context.Context, tx *sql.Tx, actor uuid.UUID, p model.ResultPeriod, remove bool) error {
	if remove {
		res, err := tx.ExecContext(ctx, `DELETE FROM class_subject_offerings WHERE class_id=$1 AND academic_session_id=$2 AND subject_id=$3 AND term_id=$4`, p.ClassID, p.AcademicSessionID, p.SubjectID, p.TermID)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			return sql.ErrNoRows
		}
		return nil
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO class_subject_offerings(class_id,academic_session_id,subject_id,created_by,term_id) VALUES($1,$2,$3,$4,$5)`, p.ClassID, p.AcademicSessionID, p.SubjectID, actor, p.TermID)
	return err
}
