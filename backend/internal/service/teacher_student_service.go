package service

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func (s *StudentEnrollmentService) validateTeacherStudentRead(
	ctx context.Context,
	tx *sql.Tx,
	teacherID, sessionID, termID uuid.UUID,
) error {
	active, err := s.enrollmentRepo.IsActiveStudentRosterTeacher(
		ctx, tx, teacherID,
	)
	if err != nil {
		return err
	}
	if !active {
		return ErrResourceForbidden
	}

	active, err = s.enrollmentRepo.IsActiveStudentRosterPeriod(
		ctx, tx, sessionID, termID,
	)
	if err != nil {
		return err
	}
	if !active {
		return fmt.Errorf(
			"%w: selected academic session and term are not active",
			ErrInvalidInput,
		)
	}
	return nil
}

type TeacherStudentRosterFilter struct {
	Search   string
	Status   string
	Page     int
	PageSize int
}

func (s *StudentEnrollmentService) TeacherStudentRoster(
	ctx context.Context,
	teacherID, classID, sessionID, termID uuid.UUID,
	filter TeacherStudentRosterFilter,
) (*model.TeacherStudentRosterResponse, error) {
	return s.readTeacherStudentRoster(
		ctx, teacherID, classID, sessionID, termID, filter, true,
	)
}

func (s *StudentEnrollmentService) TeacherStudentExport(
	ctx context.Context,
	teacherID, classID, sessionID, termID uuid.UUID,
	filter TeacherStudentRosterFilter,
) (*model.TeacherStudentRosterResponse, error) {
	filter.Page = 1
	filter.PageSize = 100
	return s.readTeacherStudentRoster(
		ctx, teacherID, classID, sessionID, termID, filter, false,
	)
}

func (s *StudentEnrollmentService) readTeacherStudentRoster(
	ctx context.Context,
	teacherID, classID, sessionID, termID uuid.UUID,
	filter TeacherStudentRosterFilter,
	paginate bool,
) (*model.TeacherStudentRosterResponse, error) {
	if teacherID == uuid.Nil {
		return nil, ErrResourceForbidden
	}
	if classID == uuid.Nil || sessionID == uuid.Nil || termID == uuid.Nil {
		return nil, ErrInvalidInput
	}

	filter.Search = strings.TrimSpace(filter.Search)
	if filter.Status == "" {
		filter.Status = "all"
	}
	if filter.Page == 0 {
		filter.Page = 1
	}
	if filter.PageSize == 0 {
		filter.PageSize = 10
	}
	if len(filter.Search) > 200 ||
		filter.Page < 1 || filter.PageSize < 1 || filter.PageSize > 100 ||
		(filter.Status != "all" &&
			filter.Status != "active" && filter.Status != "inactive") {
		return nil, ErrInvalidInput
	}

	tx, err := s.enrollmentRepo.BeginTeacherStudentRead(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.validateTeacherStudentRead(
		ctx, tx, teacherID, sessionID, termID,
	); err != nil {
		return nil, err
	}

	classTeacherIDs, err := s.enrollmentRepo.StudentRosterClassTeacherIDs(
		ctx, tx, teacherID, sessionID, termID,
	)
	if err != nil {
		return nil, err
	}
	subjectTeacherIDs, err := s.enrollmentRepo.StudentRosterSubjectTeacherIDs(
		ctx, tx, teacherID, sessionID, termID,
	)
	if err != nil {
		return nil, err
	}

	var role model.TeacherStudentAssignmentRole
	for _, id := range subjectTeacherIDs {
		if id == classID {
			role = model.TeacherStudentSubjectTeacher
			break
		}
	}
	for _, id := range classTeacherIDs {
		if id == classID {
			role = model.TeacherStudentClassTeacher
			break
		}
	}
	if role == "" {
		return nil, ErrResourceForbidden
	}

	classes, err := s.enrollmentRepo.StudentRosterClassDetails(
		ctx, tx, []uuid.UUID{classID},
	)
	if err != nil {
		return nil, err
	}
	if len(classes) != 1 {
		return nil, ErrNotFound
	}
	students, err := s.enrollmentRepo.StudentRosterStudents(
		ctx, tx, classID, sessionID, termID, role,
	)
	if err != nil {
		return nil, err
	}

	search := strings.ToLower(filter.Search)
	filtered := make([]model.TeacherStudent, 0, len(students))
	for _, student := range students {
		if filter.Status == "active" && !student.IsActive {
			continue
		}
		if filter.Status == "inactive" && student.IsActive {
			continue
		}
		if search != "" &&
			!strings.Contains(strings.ToLower(student.Name), search) &&
			!strings.Contains(strings.ToLower(student.AdmissionNumber), search) {
			continue
		}
		filtered = append(filtered, student)
	}

	totalPages := (len(filtered) + filter.PageSize - 1) / filter.PageSize
	if totalPages < 1 {
		totalPages = 1
	}
	if filter.Page > totalPages {
		filter.Page = totalPages
	}
	start := (filter.Page - 1) * filter.PageSize
	end := start + filter.PageSize
	if end > len(filtered) {
		end = len(filtered)
	}

	response := &model.TeacherStudentRosterResponse{
		AcademicSessionID: sessionID,
		TermID:            termID,
		Class: model.TeacherStudentClass{
			ID:             classes[0].ID,
			Name:           classes[0].Name,
			AssignmentRole: role,
			StudentCount:   len(students),
		},
		Students: filtered[start:end],
		Total:    len(filtered),
		Page:     filter.Page,
		PageSize: filter.PageSize,
	}
	if !paginate {
		response.Students = filtered
		response.Page = 1
		response.PageSize = len(filtered)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return response, nil
}

func (s *StudentEnrollmentService) TeacherStudentClasses(
	ctx context.Context,
	teacherID, sessionID, termID uuid.UUID,
) (*model.TeacherStudentClassesResponse, error) {
	if teacherID == uuid.Nil {
		return nil, ErrResourceForbidden
	}
	if sessionID == uuid.Nil || termID == uuid.Nil {
		return nil, ErrInvalidInput
	}

	tx, err := s.enrollmentRepo.BeginTeacherStudentRead(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.validateTeacherStudentRead(
		ctx, tx, teacherID, sessionID, termID,
	); err != nil {
		return nil, err
	}

	classTeacherIDs, err := s.enrollmentRepo.StudentRosterClassTeacherIDs(
		ctx, tx, teacherID, sessionID, termID,
	)
	if err != nil {
		return nil, err
	}
	subjectTeacherIDs, err := s.enrollmentRepo.StudentRosterSubjectTeacherIDs(
		ctx, tx, teacherID, sessionID, termID,
	)
	if err != nil {
		return nil, err
	}

	roles := make(map[uuid.UUID]model.TeacherStudentAssignmentRole)
	for _, id := range subjectTeacherIDs {
		roles[id] = model.TeacherStudentSubjectTeacher
	}
	// Apply these last so Class Teacher permissions take priority.
	for _, id := range classTeacherIDs {
		roles[id] = model.TeacherStudentClassTeacher
	}

	classIDs := make([]uuid.UUID, 0, len(roles))
	for id := range roles {
		classIDs = append(classIDs, id)
	}

	classes, err := s.enrollmentRepo.StudentRosterClassDetails(
		ctx, tx, classIDs,
	)
	if err != nil {
		return nil, err
	}
	counts, err := s.enrollmentRepo.StudentRosterClassCounts(
		ctx, tx, classIDs, sessionID, termID,
	)
	if err != nil {
		return nil, err
	}

	response := &model.TeacherStudentClassesResponse{
		AcademicSessionID: sessionID,
		TermID:            termID,
		Classes:           make([]model.TeacherStudentClass, 0, len(classes)),
	}
	for _, class := range classes {
		response.Classes = append(response.Classes, model.TeacherStudentClass{
			ID:             class.ID,
			Name:           class.Name,
			AssignmentRole: roles[class.ID],
			StudentCount:   counts[class.ID],
		})
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return response, nil
}
