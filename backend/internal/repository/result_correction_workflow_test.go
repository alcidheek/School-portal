package repository

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestCorrectedResultRequiresFreshSigningAndApproval(t *testing.T) {
	t.Run("compiled", func(t *testing.T) {
		testCorrectedResultRequiresFreshSigningAndApproval(t, false, false)
	})
	t.Run("class_teacher_signed", func(t *testing.T) {
		testCorrectedResultRequiresFreshSigningAndApproval(t, true, false)
	})
	t.Run("multiple_selected_subjects", func(t *testing.T) {
		testCorrectedResultRequiresFreshSigningAndApproval(t, true, true)
	})
	t.Run("concurrent_selected_submissions", func(t *testing.T) {
		testCorrectedResultRequiresFreshSigningAndApproval(t, true, true, true)
	})
}

func testCorrectedResultRequiresFreshSigningAndApproval(t *testing.T, signFirst, returnBoth bool, concurrent ...bool) {
	f := timetableSeed(t)
	student, admin := uuid.New(), uuid.New()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES
		($1,'Student','student@test.invalid','unused','STUDENT'),
		($2,'Administrator','admin@test.invalid','unused','ADMIN')`,
		student, admin)

	exec(`INSERT INTO student_enrollments
		(student_id,class_id,academic_session_id,term_id)
		VALUES($1,$2,$3,$4)`, student, f.class, f.session, f.term)
	exec(`INSERT INTO class_teacher_assignments
		(teacher_id,class_id,academic_session_id,term_id)
		VALUES($1,$2,$3,$4)`, f.teacher, f.class, f.session, f.term)

	ctx := context.Background()
	repo := NewResultRepository(f.db)
	tx, err := repo.BeginWorkflow(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	conflict := func(err error) {
		t.Helper()
		if !errors.Is(err, ErrResultWorkflowConflict) {
			t.Fatalf("expected workflow conflict, got %v", err)
		}
	}
	period := model.ResultPeriod{
		ClassID: f.class, AcademicSessionID: f.session, TermID: f.term,
	}
	mathPeriod := period
	mathPeriod.SubjectID = f.subject
	sciencePeriod := period
	sciencePeriod.SubjectID = f.otherSubject

	mathResult := &model.Result{
		ID: uuid.New(), StudentID: student, ClassID: f.class,
		AcademicSessionID: f.session, TermID: f.term, SubjectID: f.subject,
		CAScore: 30, ExamScore: 50, TotalScore: 80,
		Grade: "A", Remark: "Excellent",
	}
	scienceResult := *mathResult
	scienceResult.ID = uuid.New()
	scienceResult.SubjectID = f.otherSubject

	must(repo.SaveDraft(ctx, tx, f.teacher, mathResult, false))
	must(repo.SaveDraft(ctx, tx, f.otherTeacher, &scienceResult, false))
	must(repo.Transition(ctx, tx, f.teacher, mathPeriod, "submitted", ""))
	pending, err := repo.CompileClassResultAfterSubmission(
		ctx, tx, f.teacher, mathPeriod,
	)
	must(err)
	if pending != nil {
		t.Fatal("compiled before every subject was submitted")
	}

	must(repo.Transition(ctx, tx, f.otherTeacher, sciencePeriod, "submitted", ""))
	first, err := repo.CompileClassResultAfterSubmission(
		ctx, tx, f.otherTeacher, sciencePeriod,
	)
	must(err)
	if first == nil {
		t.Fatal("final submission did not compile Version 1")
	}
	must(repo.SaveClassResultRemarks(ctx, tx, f.teacher,
		model.RoleTeacher, first.ID, map[uuid.UUID]string{
			student: "First version reviewed",
		}))
	if signFirst {
		key := "result-signatures/" + first.ID.String() + "/teacher/archived-test-image"
		_, err = repo.SignClassResult(ctx, tx, f.teacher, first.ID, &key)
		must(err)
	}
	history, err := repo.ClassResultReview(ctx, tx, first.ID)
	must(err)

	var unaffectedBefore model.ResultBatch
	must(tx.QueryRowContext(ctx, `
		SELECT status, submitted_by, submitted_at, reviewed_by,
		       reviewed_at, rejection_reason
		FROM result_batches
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		  AND subject_id=$4
	`, f.class, f.session, f.term, f.otherSubject).Scan(
		&unaffectedBefore.Status, &unaffectedBefore.SubmittedBy,
		&unaffectedBefore.SubmittedAt, &unaffectedBefore.ReviewedBy,
		&unaffectedBefore.ReviewedAt, &unaffectedBefore.RejectionReason,
	))

	selected := []uuid.UUID{f.subject}
	if returnBoth {
		selected = append(selected, f.otherSubject)
	}
	for _, invalid := range [][]uuid.UUID{nil, {uuid.Nil}, {f.subject, f.subject}, {f.subject, uuid.New()}} {
		_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Invalid selection", invalid...)
		conflict(err)
	}
	// A failure after the version/batch updates must roll back both histories.
	var auditCountBefore int
	must(tx.QueryRowContext(ctx, `SELECT count(*) FROM result_batch_events`).Scan(&auditCountBefore))
	mustExec := func(query string, args ...any) {
		t.Helper()
		_, err := tx.ExecContext(ctx, query, args...)
		must(err)
	}
	mustExec(`SAVEPOINT failed_return`)
	mustExec(`CREATE FUNCTION fail_return_audit() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN RAISE EXCEPTION 'injected return audit failure'; END; $$`)
	mustExec(`CREATE TRIGGER fail_return_audit BEFORE INSERT ON result_batch_events
		FOR EACH ROW EXECUTE FUNCTION fail_return_audit()`)
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Must roll back", selected...)
	if err == nil {
		t.Fatal("injected audit failure did not abort return")
	}
	mustExec(`ROLLBACK TO SAVEPOINT failed_return`)
	mustExec(`RELEASE SAVEPOINT failed_return`)
	unchanged, err := repo.ClassResultReview(ctx, tx, first.ID)
	must(err)
	if !reflect.DeepEqual(unchanged, history) {
		t.Fatal("failed return changed the historical version")
	}
	var auditCountAfter int
	must(tx.QueryRowContext(ctx, `SELECT count(*) FROM result_batch_events`).Scan(&auditCountAfter))
	if auditCountAfter != auditCountBefore {
		t.Fatal("failed return left partial audit events")
	}
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID,
		"Correct selected subjects", selected...)
	must(err)
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Duplicate return", selected...)
	conflict(err)
	var returnedAuditCount int
	must(tx.QueryRowContext(ctx, `SELECT count(*) FROM result_batch_events
		WHERE action='rejected' AND actor_id=$1 AND reason='Correct selected subjects'
		  AND occurred_at IS NOT NULL`, admin).Scan(&returnedAuditCount))
	if returnedAuditCount != len(selected) {
		t.Fatal("selected subject return audit is incomplete")
	}
	var versionReason string
	must(tx.QueryRowContext(ctx, `SELECT reason FROM class_result_version_events
		WHERE version_id=$1 AND action='returned' AND actor_id=$2`, first.ID, admin).Scan(&versionReason))
	for _, id := range selected {
		if !strings.Contains(versionReason, id.String()) {
			t.Fatal("version return audit omitted a selected subject")
		}
	}
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Duplicate return", selected...)
	conflict(err)
	var returnedReason string
	must(tx.QueryRowContext(ctx, `SELECT reason FROM class_result_version_events
		WHERE version_id=$1 AND action='returned' AND actor_id=$2 AND occurred_at IS NOT NULL`,
		first.ID, admin).Scan(&returnedReason))
	for _, id := range selected {
		if !strings.Contains(returnedReason, id.String()) {
			t.Fatal("version return audit omitted selected subject")
		}
	}
	var rejectedEvents int
	must(tx.QueryRowContext(ctx, `SELECT count(*) FROM result_batch_events
		WHERE action='rejected' AND actor_id=$1 AND reason='Correct selected subjects'
		AND occurred_at IS NOT NULL`, admin).Scan(&rejectedEvents))
	if rejectedEvents != len(selected) {
		t.Fatal("return audit changed unaffected subjects or omitted selected subjects")
	}
	var unaffectedAfter model.ResultBatch
	must(tx.QueryRowContext(ctx, `
		SELECT status, submitted_by, submitted_at, reviewed_by,
		       reviewed_at, rejection_reason
		FROM result_batches
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		  AND subject_id=$4
	`, f.class, f.session, f.term, f.otherSubject).Scan(
		&unaffectedAfter.Status, &unaffectedAfter.SubmittedBy,
		&unaffectedAfter.SubmittedAt, &unaffectedAfter.ReviewedBy,
		&unaffectedAfter.ReviewedAt, &unaffectedAfter.RejectionReason,
	))
	if !returnBoth && (unaffectedAfter.Status != "submitted" ||
		!reflect.DeepEqual(unaffectedBefore, unaffectedAfter)) {
		t.Fatal("return changed the unaffected subject submission")
	}
	if !returnBoth {
		var count int
		must(tx.QueryRowContext(ctx, `SELECT count(*) FROM result_batch_events WHERE subject_id=$1`, f.otherSubject).Scan(&count))
		if count != 1 {
			t.Fatal("return added events to the unaffected subject")
		}
	}
	if returnBoth && unaffectedAfter.Status != "rejected" {
		t.Fatal("second selected subject was not returned")
	}
	var selectedStatus string
	must(tx.QueryRowContext(ctx, `
		SELECT status FROM result_batches
		WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3
		  AND subject_id=$4
	`, f.class, f.session, f.term, f.subject).Scan(&selectedStatus))
	if selectedStatus != "rejected" {
		t.Fatal("selected subject was not returned for correction")
	}

	if !returnBoth {
		pending, err = repo.CompileClassResultAfterSubmission(
			ctx, tx, f.otherTeacher, sciencePeriod,
		)
		must(err)
		if pending != nil {
			t.Fatal("compiled before the selected subject was resubmitted")
		}
	}
	mathResult.CAScore = 35
	mathResult.ExamScore = 60
	mathResult.TotalScore = 95
	if err = repo.SaveDraft(ctx, tx, f.otherTeacher, mathResult, true); !errors.Is(err, ErrResultWorkflowForbidden) {
		t.Fatalf("unassigned teacher edited selected subject: %v", err)
	}
	if err = repo.Transition(ctx, tx, f.otherTeacher, mathPeriod, "submitted", ""); !errors.Is(err, ErrResultWorkflowForbidden) {
		t.Fatalf("unassigned teacher resubmitted selected subject: %v", err)
	}
	must(repo.SaveDraft(ctx, tx, f.teacher, mathResult, true))
	// Even after editing scores, explicit resubmission is required.
	var versionsBeforeResubmit int
	must(tx.QueryRowContext(ctx, `SELECT count(*) FROM class_result_versions`).Scan(&versionsBeforeResubmit))
	if versionsBeforeResubmit != 1 {
		t.Fatal("editing scores compiled a new version without resubmission")
	}
	if len(concurrent) > 0 && concurrent[0] {
		must(tx.Commit())
		start := make(chan struct{})
		outcomes := make(chan error, 2)
		for _, submission := range []struct {
			actor  uuid.UUID
			period model.ResultPeriod
		}{{f.teacher, mathPeriod}, {f.otherTeacher, sciencePeriod}} {
			go func(actor uuid.UUID, p model.ResultPeriod) {
				<-start
				workerCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
				defer cancel()
				workerTx, workerErr := repo.BeginWorkflow(workerCtx)
				if workerErr == nil {
					defer workerTx.Rollback()
					workerErr = repo.Transition(workerCtx, workerTx, actor, p, "submitted", "")
					if workerErr == nil {
						_, workerErr = repo.CompileClassResultAfterSubmission(workerCtx, workerTx, actor, p)
					}
					if workerErr == nil {
						workerErr = workerTx.Commit()
					}
				}
				outcomes <- workerErr
			}(submission.actor, submission.period)
		}
		close(start)
		must(<-outcomes)
		must(<-outcomes)
		tx, err = repo.BeginWorkflow(ctx)
		must(err)
		defer tx.Rollback()
	} else {
		must(repo.Transition(ctx, tx, f.teacher, mathPeriod, "submitted", ""))
	}

	var second *model.ClassResultVersion
	if len(concurrent) > 0 && concurrent[0] {
		latest, latestErr := repo.LatestClassResultReview(ctx, tx, period)
		must(latestErr)
		second = &latest.Version
		var count int
		must(tx.QueryRowContext(ctx, `SELECT count(*) FROM class_result_versions`).Scan(&count))
		if count != 2 {
			t.Fatalf("concurrent submissions created %d versions", count)
		}
	} else {
		second, err = repo.CompileClassResultAfterSubmission(
			ctx, tx, f.teacher, mathPeriod,
		)
		must(err)
		if returnBoth {
			if second != nil {
				t.Fatal("compiled while another selected subject awaited resubmission")
			}
			must(repo.Transition(ctx, tx, f.otherTeacher, sciencePeriod, "submitted", ""))
			second, err = repo.CompileClassResultAfterSubmission(
				ctx, tx, f.otherTeacher, sciencePeriod,
			)
			must(err)
		}
	}
	if second == nil || second.ID == first.ID ||
		second.VersionNumber != first.VersionNumber+1 {
		t.Fatal("correction did not create a new version")
	}
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Return superseded version", selected...)
	conflict(err)
	// Check the latest-version guard independently of the status guard.
	mustExec(`SAVEPOINT older_compiled`)
	mustExec(`UPDATE class_result_versions SET status='compiled' WHERE id=$1`, first.ID)
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Return older compiled version", selected...)
	conflict(err)
	mustExec(`ROLLBACK TO SAVEPOINT older_compiled`)
	pending, err = repo.CompileClassResultAfterSubmission(
		ctx, tx, f.teacher, mathPeriod,
	)
	must(err)
	if pending != nil {
		t.Fatal("repeated compilation created a duplicate version")
	}
	review, err := repo.ClassResultReview(ctx, tx, second.ID)
	must(err)
	v := review.Version
	if v.Status != "compiled" || v.ClassTeacherSignedBy != nil ||
		v.ClassTeacherSignedAt != nil || v.AdminApprovedBy != nil ||
		v.AdminApprovedAt != nil || v.ClassTeacherSignatureObjectKey != nil ||
		v.AdministratorSignatureObjectKey != nil {
		t.Fatal("new version inherited signing or approval")
	}
	if len(review.Students) != 1 || review.Students[0].TotalScore != 175 ||
		review.Students[0].ClassTeacherRemark != "" ||
		review.Students[0].AdminRemark != "" {
		t.Fatal("incorrect corrected scores or inherited remarks")
	}

	_, err = repo.ApproveClassResult(ctx, tx, admin, second.ID)
	conflict(err)
	_, err = repo.Publish(ctx, tx, admin, period)
	conflict(err)
	_, err = repo.SignClassResult(ctx, tx, f.teacher, second.ID)
	conflict(err)

	must(repo.SaveClassResultRemarks(ctx, tx, f.teacher,
		model.RoleTeacher, second.ID, map[uuid.UUID]string{
			student: "Corrected version reviewed",
		}))
	_, err = repo.SignClassResult(ctx, tx, f.teacher, second.ID)
	must(err)
	_, err = repo.ApproveClassResult(ctx, tx, admin, second.ID)
	conflict(err)
	_, err = repo.Publish(ctx, tx, admin, period)
	conflict(err)

	must(repo.SaveClassResultRemarks(ctx, tx, admin,
		model.RoleAdmin, second.ID, map[uuid.UUID]string{
			student: "Corrected version approved",
		}))
	_, err = repo.ApproveClassResult(ctx, tx, admin, second.ID)
	must(err)
	_, err = repo.ReturnClassResult(ctx, tx, admin, second.ID, "Return approved version", selected...)
	conflict(err)
	publication, err := repo.Publish(ctx, tx, admin, period)
	must(err)
	if publication.ResultVersionID == nil ||
		*publication.ResultVersionID != second.ID {
		t.Fatal("publication did not select the corrected version")
	}
	_, err = repo.ReturnClassResult(ctx, tx, admin, second.ID, "Return published version", selected...)
	conflict(err)
	// Publication must block return independently of the version's status.
	mustExec(`SAVEPOINT published_compiled`)
	mustExec(`UPDATE class_result_versions SET status='compiled' WHERE id=$1`, second.ID)
	_, err = repo.ReturnClassResult(ctx, tx, admin, second.ID, "Return published compiled version", selected...)
	conflict(err)
	mustExec(`ROLLBACK TO SAVEPOINT published_compiled`)

	old, err := repo.ClassResultReview(ctx, tx, first.ID)
	must(err)
	if old.Version.Status != "superseded" ||
		!reflect.DeepEqual(old.Subjects, history.Subjects) ||
		!reflect.DeepEqual(old.Students, history.Students) ||
		!reflect.DeepEqual(old.Version.ClassTeacherSignedBy,
			history.Version.ClassTeacherSignedBy) ||
		!reflect.DeepEqual(old.Version.ClassTeacherSignedAt,
			history.Version.ClassTeacherSignedAt) ||
		!reflect.DeepEqual(old.Version.ClassTeacherSignatureObjectKey,
			history.Version.ClassTeacherSignatureObjectKey) {
		t.Fatal("historical result snapshot or signing identity changed")
	}
	must(tx.Commit())
}
