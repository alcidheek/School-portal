package service

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func (s *ResultService) TermConfiguration(ctx context.Context, actor uuid.UUID, p model.ResultPeriod, change *model.TermConfigurationChange) (*model.TermConfiguration, error) {
	return s.TermConfigurationWithReason(ctx, actor, p, change, "", "")
}

func (s *ResultService) TermConfigurationWithReason(
	ctx context.Context,
	actor uuid.UUID,
	p model.ResultPeriod,
	change *model.TermConfigurationChange,
	reasonCode string,
	customReason string,
) (*model.TermConfiguration, error) {
	if err := validateResultPeriod(p, false, true); err != nil {
		return nil, err
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	if change != nil {
		if change.ResultPeriod != p {
			return nil, ErrInvalidInput
		}
		if change.Operation != "add" && change.Operation != "replace" && change.Operation != "remove" {
			return nil, fmt.Errorf("%w: operation must be add, replace or remove", ErrInvalidInput)
		}
		switch change.Category {
		case "enrollment":
			if change.StudentID == uuid.Nil || change.Operation == "replace" {
				return nil, ErrInvalidInput
			}
		case "offerings":
			if p.SubjectID == uuid.Nil || change.Operation == "replace" {
				return nil, ErrInvalidInput
			}
		case "subject_teachers":
			if p.SubjectID == uuid.Nil {
				return nil, ErrInvalidInput
			}
			fallthrough
		case "class_teachers":
			if change.Operation != "remove" && change.TeacherID == uuid.Nil {
				return nil, ErrInvalidInput
			}
		default:
			return nil, ErrInvalidInput
		}
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleAdmin); err != nil {
		return nil, err
	}
	if err = s.resultRepo.ValidateOfferingPeriod(ctx, tx, p); err != nil {
		return nil, err
	}
	before, err := s.resultRepo.TermConfiguration(ctx, tx, p)
	if err != nil {
		return nil, err
	}

	if change != nil {
		if change.Operation == "add" &&
			(change.Category == "class_teachers" || change.Category == "subject_teachers") {
			if change.Category == "class_teachers" && before.ClassTeacher != nil {
				return nil, fmt.Errorf("%w: a Class Teacher is already assigned; use the audited reassignment workflow", ErrConflict)
			}
			if change.Category == "subject_teachers" {
				for _, assignment := range before.SubjectTeachers {
					if assignment.SubjectID == p.SubjectID {
						return nil, fmt.Errorf("%w: a Subject Teacher is already assigned; use the audited reassignment workflow", ErrConflict)
					}
				}
			}
			if before.Locked {
				reason, reasonErr := optionalTeacherAssignmentReason(reasonCode, customReason)
				if reasonErr != nil {
					return nil, reasonErr
				}
				return s.addSubmittedTeacher(ctx, tx, actor, p, *change, before, reason)
			}
		}

		if before.Locked {
			return nil, fmt.Errorf(
				"%w: class-term configuration is locked after first submission",
				ErrConflict,
			)
		}
		if change.Category == "class_teachers" &&
			change.Operation == "replace" &&
			before.ClassTeacher != nil &&
			before.ClassTeacher.ID != change.TeacherID {
			return nil, fmt.Errorf("%w: use the audited teacher reassignment workflow", ErrConflict)
		}
		if change.Category == "subject_teachers" && change.Operation == "replace" {
			for _, assignment := range before.SubjectTeachers {
				if assignment.SubjectID == p.SubjectID && assignment.Teacher.ID != change.TeacherID {
					return nil, fmt.Errorf("%w: use the audited teacher reassignment workflow", ErrConflict)
				}
			}
		}

		if change.Category == "enrollment" {
			if err := s.resultRepo.ValidateActiveEnrollmentPeriod(
				ctx,
				tx,
				p,
			); err != nil {
				return nil, err
			}
		}

		if err := s.resultRepo.ChangeTermConfiguration(
			ctx,
			tx,
			actor,
			*change,
		); err != nil {
			return nil, err
		}
	}

	after := before
	if change != nil {
		after, err = s.resultRepo.TermConfiguration(ctx, tx, p)
		if err != nil {
			return nil, err
		}
		if err = s.resultRepo.AuditConfiguration(ctx, tx, actor, p, change.Category+"."+change.Operation, before, after); err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return after, nil
}

// addSubmittedTeacher assigns a teacher to an existing, unassigned slot after
// another subject has submitted. The database migration validates the
// transaction-scoped window against signing and publication state.
func (s *ResultService) addSubmittedTeacher(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	p model.ResultPeriod,
	change model.TermConfigurationChange,
	before *model.TermConfiguration,
	reason string,
) (*model.TermConfiguration, error) {
	if change.Category != "class_teachers" && change.Category != "subject_teachers" {
		return nil, ErrInvalidInput
	}
	if change.Category == "class_teachers" && p.SubjectID != uuid.Nil {
		return nil, ErrInvalidInput
	}
	if err := s.resultRepo.ValidateActiveEnrollmentPeriod(ctx, tx, p); err != nil {
		return nil, err
	}
	if change.Category == "subject_teachers" {
		if err := s.resultRepo.ValidatePeriod(ctx, tx, p, true); err != nil {
			return nil, err
		}
	}
	teacherIsCandidate := false
	for _, candidate := range before.Candidates {
		if candidate.ID == change.TeacherID && candidate.Role == model.RoleTeacher {
			teacherIsCandidate = true
			break
		}
	}
	if !teacherIsCandidate {
		return nil, fmt.Errorf("%w: active teacher required", ErrConflict)
	}

	windowID, err := s.resultRepo.OpenTeacherAssignmentCorrectionWindowWithOperation(
		ctx, tx, p, change.Category, actor, reason, "assign",
	)
	if err != nil {
		return nil, err
	}

	if err := s.resultRepo.AssignTeacher(ctx, tx, p, change.Category, change.TeacherID); err != nil {
		return nil, err
	}

	after, err := s.resultRepo.TermConfiguration(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	var auditReason *string
	if reason != "" {
		auditReason = &reason
	}
	if err = s.resultRepo.AuditTeacherAssignment(
		ctx, tx, actor, p, change.Category, auditReason, windowID, before, after,
	); err != nil {
		return nil, err
	}
	if err = s.resultRepo.CloseTeacherAssignmentCorrectionWindow(ctx, tx, windowID); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return after, nil
}

func optionalTeacherAssignmentReason(reasonCode, customReason string) (string, error) {
	if strings.TrimSpace(reasonCode) == "" && strings.TrimSpace(customReason) == "" {
		return "", nil
	}
	return validateTeacherAssignmentReason(reasonCode, customReason)
}

func validateTeacherAssignmentReason(reasonCode, customReason string) (string, error) {
	reasonCode = strings.TrimSpace(reasonCode)
	customReason = strings.TrimSpace(customReason)
	switch reasonCode {
	case "Staff Transfer", "Staff Resignation", "Assignment Correction":
		if customReason != "" {
			return "", ErrInvalidInput
		}
		return reasonCode, nil
	case "Other":
		if customReason == "" || len(customReason) > 2000 {
			return "", ErrInvalidInput
		}
		return "Other: " + customReason, nil
	default:
		return "", ErrInvalidInput
	}
}

func (s *ResultService) ReassignTermTeacher(
	ctx context.Context,
	actor uuid.UUID,
	p model.ResultPeriod,
	category string,
	teacherID uuid.UUID,
	reasonCode string,
	customReason string,
) (*model.TermConfiguration, error) {
	if category != "class_teachers" && category != "subject_teachers" {
		return nil, ErrInvalidInput
	}
	if err := validateResultPeriod(p, category == "subject_teachers", true); err != nil {
		return nil, err
	}
	if category == "class_teachers" && p.SubjectID != uuid.Nil {
		return nil, ErrInvalidInput
	}
	if teacherID == uuid.Nil {
		return nil, ErrInvalidInput
	}

	reasonCode = strings.TrimSpace(reasonCode)
	customReason = strings.TrimSpace(customReason)
	reason := reasonCode

	switch reasonCode {
	case "Staff Transfer", "Staff Resignation", "Assignment Correction":
		if customReason != "" {
			return nil, ErrInvalidInput
		}
	case "Other":
		if customReason == "" || len(customReason) > 2000 {
			return nil, ErrInvalidInput
		}
		reason = "Other: " + customReason
	default:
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

	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleAdmin); err != nil {
		return nil, err
	}
	if err = s.resultRepo.ValidateActiveEnrollmentPeriod(ctx, tx, p); err != nil {
		return nil, err
	}
	if err = s.resultRepo.ValidatePeriod(ctx, tx, p, category == "subject_teachers"); err != nil {
		return nil, err
	}

	before, err := s.resultRepo.TermConfiguration(ctx, tx, p)
	if err != nil {
		return nil, err
	}

	var windowID *uuid.UUID
	if before.Locked {
		id, openErr := s.resultRepo.OpenTeacherAssignmentCorrectionWindow(
			ctx, tx, p, category, actor, reason,
		)
		if openErr != nil {
			return nil, openErr
		}
		windowID = &id
	}

	if err = s.resultRepo.ReassignTermTeacher(ctx, tx, p, category, teacherID); err != nil {
		return nil, err
	}

	after, err := s.resultRepo.TermConfiguration(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	if err = s.resultRepo.AuditTeacherReassignment(
		ctx, tx, actor, p, category, reason, windowID, before, after,
	); err != nil {
		return nil, err
	}
	if windowID != nil {
		if err = s.resultRepo.CloseTeacherAssignmentCorrectionWindow(ctx, tx, *windowID); err != nil {
			return nil, err
		}
	}

	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return after, nil
}

func (s *ResultService) InitializeTerm(ctx context.Context, actor uuid.UUID, req model.TermInitialization) (map[string]int64, error) {
	if req.TermID == uuid.Nil || req.SourceTermID == uuid.Nil || req.AcademicSessionID == uuid.Nil || req.TermID == req.SourceTermID || len(req.Categories) == 0 {
		return nil, ErrInvalidInput
	}
	selected := map[string]bool{}
	for _, c := range req.Categories {
		switch c {
		case "enrollment", "offerings", "class_teachers", "subject_teachers":
		default:
			return nil, ErrInvalidInput
		}
		if selected[c] {
			return nil, ErrInvalidInput
		}
		selected[c] = true
	}
	req.Categories = []string{}
	for _, c := range []string{"enrollment", "offerings", "class_teachers", "subject_teachers"} {
		if selected[c] {
			req.Categories = append(req.Categories, c)
		}
	}
	if _, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin); err != nil {
		return nil, err
	}
	tx, err := s.resultRepo.BeginWorkflow(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	p := model.ResultPeriod{AcademicSessionID: req.AcademicSessionID, TermID: req.TermID}
	if err = s.resultRepo.AuthorizeWorkflow(ctx, tx, actor, p, model.RoleAdmin); err != nil {
		return nil, err
	}
	copied, err := s.resultRepo.InitializeTerm(ctx, tx, actor, req)
	if err != nil {
		return nil, err
	}
	if err = s.resultRepo.AuditConfiguration(ctx, tx, actor, p, "initialize", req, copied); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return copied, nil
}
