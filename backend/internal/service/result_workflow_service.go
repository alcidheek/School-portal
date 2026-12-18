package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
	"math"
	"strings"
)

func validateResultPeriod(p model.ResultPeriod, subject, term bool) error {
	if p.ClassID == uuid.Nil || p.AcademicSessionID == uuid.Nil || (subject && p.SubjectID == uuid.Nil) || (term && p.TermID == uuid.Nil) {
		return fmt.Errorf("%w: valid class, session, subject and term identifiers are required", ErrInvalidInput)
	}
	return nil
}
func validateResultScores(ca, exam float64) error {
	if math.IsNaN(ca) || math.IsInf(ca, 0) || ca < 0 || ca > 40 {
		return fmt.Errorf("%w: CA score must be between 0 and 40", ErrInvalidInput)
	}
	if math.IsNaN(exam) || math.IsInf(exam, 0) || exam < 0 || exam > 60 {
		return fmt.Errorf("%w: exam score must be between 0 and 60", ErrInvalidInput)
	}
	if math.Abs(ca*100-math.Round(ca*100)) > 1e-8 || math.Abs(exam*100-math.Round(exam*100)) > 1e-8 {
		return fmt.Errorf("%w: scores allow at most two decimal places", ErrInvalidInput)
	}
	return nil
}

func (s *ResultService) authorizeResultActor(ctx context.Context, actor uuid.UUID, p model.ResultPeriod, role model.Role) error {
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, role); err != nil {
		return err
	}
	if role == model.RoleTeacher {
		allowed, err := s.assignmentRepo.CanTeachSubjectInClass(ctx, actor, p.SubjectID, p.ClassID, p.AcademicSessionID, p.TermID)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrTeacherNotAssigned
		}
	}
	return nil
}
func (s *ResultService) EditDraft(ctx context.Context, actor, id uuid.UUID, req CreateResultRequest) (*model.Result, error) {
	p := model.ResultPeriod{ClassID: req.ClassID, AcademicSessionID: req.AcademicSessionID, TermID: req.TermID, SubjectID: req.SubjectID}
	if err := validateResultPeriod(p, true, true); err != nil {
		return nil, err
	}
	if id == uuid.Nil || req.StudentID == uuid.Nil {
		return nil, ErrInvalidInput
	}
	if err := validateResultScores(req.CAScore, req.ExamScore); err != nil {
		return nil, err
	}
	if err := s.authorizeResultActor(ctx, actor, p, model.RoleTeacher); err != nil {
		return nil, err
	}
	total := math.Round((req.CAScore+req.ExamScore)*100) / 100
	grade, remark := calculateGrade(total)
	v := &model.Result{ID: id, StudentID: req.StudentID, ClassID: req.ClassID, SubjectID: req.SubjectID, AcademicSessionID: req.AcademicSessionID, TermID: req.TermID, CAScore: req.CAScore, ExamScore: req.ExamScore, TotalScore: total, Grade: grade, Remark: remark}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := s.resultRepo.SaveDraft(ctx, tx, actor, v, true); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return v, nil
}
func (s *ResultService) TransitionBatch(ctx context.Context, actor uuid.UUID, p model.ResultPeriod, action, reason string) error {
	if err := validateResultPeriod(p, true, true); err != nil {
		return err
	}
	role := model.RoleAdmin
	switch action {
	case "submitted":
		role = model.RoleTeacher
	case "approved":
	case "rejected":
		reason = strings.TrimSpace(reason)
		if reason == "" || len(reason) > 2000 {
			return fmt.Errorf("%w: rejection reason must contain 1 to 2000 bytes", ErrInvalidInput)
		}
	default:
		return ErrInvalidInput
	}
	if action != "rejected" {
		reason = ""
	}
	if err := s.authorizeResultActor(ctx, actor, p, role); err != nil {
		return err
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = s.resultRepo.Transition(ctx, tx, actor, p, action, reason); err != nil {
		return err
	}
	if action == "submitted" {
		// Compilation shares this submission transaction and its advisory lock.
		// Earlier subject submissions leave the class uncompiled; the final
		// complete submission creates the snapshot exactly once.
		if _, err = s.resultRepo.CompileClassResultAfterSubmission(ctx, tx, actor, p); err != nil {
			return err
		}
	}
	return tx.Commit()
}
func (s *ResultService) PublishClassTerm(ctx context.Context, actor uuid.UUID, p model.ResultPeriod) (*model.ResultPublication, error) {
	if err := validateResultPeriod(p, false, true); err != nil {
		return nil, err
	}
	if p.SubjectID != uuid.Nil {
		return nil, fmt.Errorf("%w: publication requires the entire class-term", ErrInvalidInput)
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	publication, err := s.resultRepo.Publish(ctx, tx, actor, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return publication, nil
}

func (s *ResultService) CompileClassResult(
	ctx context.Context,
	actor uuid.UUID,
	p model.ResultPeriod,
) (*model.ClassResultVersion, error) {
	if err := validateResultPeriod(p, false, true); err != nil {
		return nil, err
	}
	if p.SubjectID != uuid.Nil {
		return nil, fmt.Errorf("%w: class compilation requires the whole class-term", ErrInvalidInput)
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleTeacher); err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	version, err := s.resultRepo.CompileClassResult(ctx, tx, actor, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *ResultService) ReviewClassResult(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
) (*model.ClassResultReview, error) {
	if versionID == uuid.Nil {
		return nil, ErrInvalidInput
	}
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, model.ResultPeriod{}, user.Role); err != nil {
		return nil, err
	}
	review, err := s.resultRepo.ClassResultReview(ctx, tx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	if user.Role == model.RoleTeacher {
		allowed, accessErr := s.assignmentRepo.IsClassTeacher(
			ctx, actor, review.Version.ClassID,
			review.Version.AcademicSessionID, review.Version.TermID,
		)
		if accessErr != nil {
			return nil, accessErr
		}
		if !allowed {
			return nil, ErrResourceForbidden
		}
	}

	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return review, nil
}

func (s *ResultService) ReviewLatestClassResult(
	ctx context.Context,
	actor uuid.UUID,
	p model.ResultPeriod,
) (*model.ClassResultReview, error) {
	if err := validateResultPeriod(p, false, true); err != nil {
		return nil, err
	}
	if p.SubjectID != uuid.Nil {
		return nil, fmt.Errorf("%w: class-result review requires the whole class-term", ErrInvalidInput)
	}
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, user.Role); err != nil {
		return nil, err
	}
	if err = s.resultRepo.ValidatePeriod(ctx, tx, p, false); err != nil {
		return nil, err
	}
	if user.Role == model.RoleTeacher {
		allowed, accessErr := s.assignmentRepo.IsClassTeacher(
			ctx, actor, p.ClassID, p.AcademicSessionID, p.TermID,
		)
		if accessErr != nil {
			return nil, accessErr
		}
		if !allowed {
			return nil, ErrResourceForbidden
		}
	}

	review, err := s.resultRepo.LatestClassResultReview(ctx, tx, p)
	noVersion := errors.Is(err, sql.ErrNoRows)
	if err != nil && !noVersion {
		return nil, err
	}

	// Opening the authorized Class Teacher review also recovers class terms
	// whose subject batches were all submitted before automatic compilation
	// was available. BeginWorkflow holds the shared advisory lock, so concurrent
	// page loads cannot create duplicate versions.
	shouldCompile := user.Role == model.RoleTeacher &&
		(noVersion || review.Version.Status == "returned" || review.Version.Status == "superseded")
	if shouldCompile {
		progress, progressErr := s.resultRepo.Review(ctx, tx, p)
		if progressErr != nil {
			return nil, progressErr
		}
		allSubmitted := len(progress.Batches) > 0
		for _, batch := range progress.Batches {
			if batch.Status != "submitted" && batch.Status != "approved" {
				allSubmitted = false
				break
			}
		}

		if allSubmitted {
			if progress.Publication != nil {
				return nil, fmt.Errorf("%w: a published class-term cannot be recompiled", repository.ErrResultWorkflowConflict)
			}
			version, compileErr := s.resultRepo.CompileClassResult(ctx, tx, actor, p)
			if compileErr != nil {
				return nil, compileErr
			}
			review, err = s.resultRepo.ClassResultReview(ctx, tx, version.ID)
			if err != nil {
				return nil, err
			}
		} else if noVersion {
			return nil, ErrNotFound
		}
	} else if noVersion {
		return nil, ErrNotFound
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return review, nil
}

func (s *ResultService) ReviewClassSubmissionProgress(
	ctx context.Context,
	actor uuid.UUID,
	p model.ResultPeriod,
) (*model.ResultReview, error) {
	if err := validateResultPeriod(p, false, true); err != nil {
		return nil, err
	}
	if p.SubjectID != uuid.Nil {
		return nil, fmt.Errorf("%w: class submission progress requires the whole class-term", ErrInvalidInput)
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleTeacher); err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleTeacher); err != nil {
		return nil, err
	}
	allowed, err := s.assignmentRepo.IsClassTeacher(
		ctx, actor, p.ClassID, p.AcademicSessionID, p.TermID,
	)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrResourceForbidden
	}
	if err = s.resultRepo.ValidatePeriod(ctx, tx, p, false); err != nil {
		return nil, err
	}
	review, err := s.resultRepo.Review(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return review, nil
}

func (s *ResultService) SaveClassResultRemarks(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
	remarks map[uuid.UUID]string,
) error {
	if versionID == uuid.Nil || len(remarks) == 0 {
		return ErrInvalidInput
	}
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	review, err := s.resultRepo.ClassResultReview(ctx, tx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	period := model.ResultPeriod{
		ClassID:           review.Version.ClassID,
		AcademicSessionID: review.Version.AcademicSessionID,
		TermID:            review.Version.TermID,
	}
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, period, user.Role); err != nil {
		return err
	}
	if user.Role == model.RoleTeacher {
		allowed, accessErr := s.assignmentRepo.IsClassTeacher(
			ctx, actor, period.ClassID, period.AcademicSessionID, period.TermID,
		)
		if accessErr != nil {
			return accessErr
		}
		if !allowed {
			return ErrResourceForbidden
		}
	}
	if err = s.resultRepo.SaveClassResultRemarks(ctx, tx, actor, user.Role, versionID, remarks); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *ResultService) SignClassResult(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
) (*model.ClassResultVersion, error) {
	if versionID == uuid.Nil {
		return nil, ErrInvalidInput
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleTeacher); err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	review, err := s.resultRepo.ClassResultReview(ctx, tx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	period := model.ResultPeriod{
		ClassID:           review.Version.ClassID,
		AcademicSessionID: review.Version.AcademicSessionID,
		TermID:            review.Version.TermID,
	}
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, period, model.RoleTeacher); err != nil {
		return nil, err
	}
	allowed, err := s.assignmentRepo.IsClassTeacher(
		ctx, actor, period.ClassID, period.AcademicSessionID, period.TermID,
	)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrResourceForbidden
	}
	snapshot, err := s.signatureService.Capture(
		ctx, tx, actor, versionID, model.RoleTeacher,
	)
	if err != nil {
		return nil, err
	}
	version, err := s.resultRepo.SignClassResult(
		ctx, tx, actor, versionID, snapshot.ObjectKey,
	)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *ResultService) ApproveClassResult(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
) (*model.ClassResultVersion, error) {
	if versionID == uuid.Nil {
		return nil, ErrInvalidInput
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin); err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	review, err := s.resultRepo.ClassResultReview(ctx, tx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	period := model.ResultPeriod{
		ClassID:           review.Version.ClassID,
		AcademicSessionID: review.Version.AcademicSessionID,
		TermID:            review.Version.TermID,
	}
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, period, model.RoleAdmin); err != nil {
		return nil, err
	}
	snapshot, err := s.signatureService.Capture(
		ctx, tx, actor, versionID, model.RoleAdmin,
	)
	if err != nil {
		return nil, err
	}
	version, err := s.resultRepo.ApproveClassResult(
		ctx, tx, actor, versionID, snapshot.ObjectKey,
	)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *ResultService) ReturnClassResult(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
	reason string,
	subjectIDs ...uuid.UUID,
) (*model.ClassResultVersion, error) {
	reason = strings.TrimSpace(reason)
	if versionID == uuid.Nil || reason == "" || len(reason) > 2000 || len(subjectIDs) == 0 {
		return nil, ErrInvalidInput
	}
	seen := make(map[uuid.UUID]bool, len(subjectIDs))
	for _, id := range subjectIDs {
		if id == uuid.Nil || seen[id] {
			return nil, ErrInvalidInput
		}
		seen[id] = true
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin); err != nil {
		return nil, err
	}

	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	review, err := s.resultRepo.ClassResultReview(ctx, tx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	period := model.ResultPeriod{
		ClassID:           review.Version.ClassID,
		AcademicSessionID: review.Version.AcademicSessionID,
		TermID:            review.Version.TermID,
	}
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, period, model.RoleAdmin); err != nil {
		return nil, err
	}
	version, err := s.resultRepo.ReturnClassResult(ctx, tx, actor, versionID, reason, subjectIDs...)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *ResultService) ManageOfferings(ctx context.Context, actor uuid.UUID, p model.ResultPeriod, operation string) ([]model.EntityReference, error) {
	var change *model.TermConfigurationChange
	switch operation {
	case "list":
	case "add", "remove":
		change = &model.TermConfigurationChange{ResultPeriod: p, Category: "offerings", Operation: operation}
	default:
		return nil, ErrInvalidInput
	}
	configuration, err := s.TermConfiguration(ctx, actor, p, change)
	if err != nil {
		return nil, err
	}
	return configuration.Subjects, nil
}
func (s *ResultService) ReviewBatches(ctx context.Context, actor uuid.UUID, p model.ResultPeriod, teacher bool) (*model.ResultReview, error) {
	if err := validateResultPeriod(p, teacher, true); err != nil {
		return nil, err
	}
	role := model.RoleAdmin
	if teacher {
		role = model.RoleTeacher
	}
	if err := s.authorizeResultActor(ctx, actor, p, role); err != nil {
		return nil, err
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, role); err != nil {
		return nil, err
	}
	if err = s.resultRepo.ValidatePeriod(ctx, tx, p, teacher); err != nil {
		return nil, err
	}
	review, err := s.resultRepo.Review(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return review, nil
}

func (s *ResultService) WorkflowOptions(ctx context.Context, actor uuid.UUID, role model.Role) (*model.ResultOptions, error) {
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, role); err != nil {
		return nil, err
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	options, err := s.resultRepo.WorkflowOptions(ctx, tx, actor, role)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return options, nil
}
