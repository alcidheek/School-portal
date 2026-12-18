package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
)

type AnnouncementService struct {
	announcementRepo *repository.AnnouncementRepository
	userRepo         *repository.UserRepository
	assignmentRepo   *repository.TeacherAssignmentRepository
	sessionRepo      *repository.AcademicSessionRepository
	termRepo         *repository.TermRepository
}

func NewAnnouncementService(
	announcementRepo *repository.AnnouncementRepository,
	userRepo *repository.UserRepository,
	assignmentRepo *repository.TeacherAssignmentRepository,
	sessionRepo *repository.AcademicSessionRepository,
	termRepo *repository.TermRepository,
) *AnnouncementService {
	return &AnnouncementService{
		announcementRepo: announcementRepo,
		userRepo:         userRepo,
		assignmentRepo:   assignmentRepo,
		sessionRepo:      sessionRepo,
		termRepo:         termRepo,
	}
}

func (s *AnnouncementService) ListForStudent(
	ctx context.Context,
	studentID uuid.UUID,
) ([]model.StudentAnnouncement, error) {
	if _, err := activeAcademicActor(ctx, s.userRepo, studentID, model.RoleStudent); err != nil {
		return nil, err
	}
	items, err := s.announcementRepo.ListForStudent(ctx, studentID)
	if err != nil {
		return nil, fmt.Errorf("list student announcements: %w", err)
	}
	return items, nil
}

func (s *AnnouncementService) ListForStudentPage(
	ctx context.Context,
	studentID uuid.UUID,
	filter model.StudentAnnouncementFilter,
) (*model.StudentAnnouncementPage, error) {
	if _, err := activeAcademicActor(ctx, s.userRepo, studentID, model.RoleStudent); err != nil {
		return nil, err
	}

	if filter.Status == "" {
		filter.Status = "all"
	}
	if filter.Status != "all" && filter.Status != "unread" && filter.Status != "read" {
		return nil, fmt.Errorf("%w: unsupported announcement status", ErrInvalidInput)
	}
	filter.Search = strings.TrimSpace(filter.Search)
	if len(filter.Search) > 200 {
		return nil, fmt.Errorf("%w: search must not exceed 200 bytes", ErrInvalidInput)
	}
	if filter.Page == 0 {
		filter.Page = 1
	}
	if filter.PageSize == 0 {
		filter.PageSize = 5
	}
	if filter.Page < 1 || filter.Page > 1000000 ||
		filter.PageSize < 1 || filter.PageSize > 100 {
		return nil, fmt.Errorf("%w: invalid announcement pagination", ErrInvalidInput)
	}

	page, err := s.announcementRepo.ListForStudentPage(ctx, studentID, filter)
	if err != nil {
		return nil, fmt.Errorf("list student announcement page: %w", err)
	}
	return page, nil
}

func (s *AnnouncementService) CreateDraft(ctx context.Context, actor uuid.UUID, announcement *model.Announcement) error {
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return err
	}
	if announcement == nil {
		return fmt.Errorf("%w: announcement is required", ErrInvalidInput)
	}
	if err := normalizeAnnouncement(announcement); err != nil {
		return err
	}
	if user.Role == model.RoleTeacher && announcement.Audience != model.AnnouncementAudienceClasses {
		return ErrResourceForbidden
	}
	if err := s.authorizeClassTargets(ctx, user, announcement); err != nil {
		return err
	}
	announcement.ID = uuid.Nil
	announcement.CreatedBy = user.ID
	announcement.PublishedAt = nil
	announcement.DeletedAt = nil
	return s.announcementRepo.CreateDraft(ctx, announcement)
}

func (s *AnnouncementService) ListForManagement(ctx context.Context, actor uuid.UUID) ([]model.Announcement, error) {
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return nil, err
	}
	announcements, err := s.announcementRepo.List(ctx)
	if err != nil {
		return nil, fmt.Errorf("list announcements: %w", err)
	}
	if user.Role == model.RoleAdmin {
		return announcements, nil
	}
	owned := make([]model.Announcement, 0)
	for _, announcement := range announcements {
		if announcement.CreatedBy == user.ID {
			owned = append(owned, announcement)
		}
	}
	return owned, nil
}

func (s *AnnouncementService) UpdateDraft(ctx context.Context, actor uuid.UUID, announcement *model.Announcement) error {
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return err
	}
	if announcement == nil || announcement.ID == uuid.Nil {
		return fmt.Errorf("%w: announcement id and content are required", ErrInvalidInput)
	}
	existing, err := s.announcementRepo.GetByID(ctx, announcement.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: announcement not found", ErrNotFound)
	}
	if err != nil {
		return fmt.Errorf("get announcement: %w", err)
	}
	if user.Role == model.RoleTeacher && existing.CreatedBy != user.ID {
		return ErrResourceForbidden
	}
	if existing.PublishedAt != nil {
		return fmt.Errorf("%w: published announcements cannot be edited", ErrConflict)
	}
	if err := normalizeAnnouncement(announcement); err != nil {
		return err
	}
	if user.Role == model.RoleTeacher && announcement.Audience != model.AnnouncementAudienceClasses {
		return ErrResourceForbidden
	}
	if err := s.authorizeClassTargets(ctx, user, announcement); err != nil {
		return err
	}
	announcement.CreatedBy = existing.CreatedBy
	announcement.CreatedAt = existing.CreatedAt
	return s.announcementRepo.UpdateDraft(ctx, announcement)
}

func (s *AnnouncementService) Publish(ctx context.Context, actor, announcementID uuid.UUID) error {
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return err
	}
	if announcementID == uuid.Nil {
		return fmt.Errorf("%w: announcement id is required", ErrInvalidInput)
	}
	announcement, err := s.announcementRepo.GetByID(ctx, announcementID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: announcement not found", ErrNotFound)
	}
	if err != nil {
		return fmt.Errorf("get announcement: %w", err)
	}
	if user.Role == model.RoleTeacher {
		if announcement.CreatedBy != user.ID {
			return ErrResourceForbidden
		}
		if announcement.Audience != model.AnnouncementAudienceClasses {
			return ErrResourceForbidden
		}
	}
	if err := s.authorizeClassTargets(ctx, user, announcement); err != nil {
		return err
	}
	if err := s.announcementRepo.Publish(ctx, announcementID); errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: announcement is not a draft", ErrConflict)
	} else if err != nil {
		return fmt.Errorf("publish announcement: %w", err)
	}
	return nil
}

func (s *AnnouncementService) SoftDelete(ctx context.Context, actor, announcementID uuid.UUID) error {
	user, err := activeAcademicActor(ctx, s.userRepo, actor, model.RoleAdmin, model.RoleTeacher)
	if err != nil {
		return err
	}
	if announcementID == uuid.Nil {
		return fmt.Errorf("%w: announcement id is required", ErrInvalidInput)
	}
	announcement, err := s.announcementRepo.GetByID(ctx, announcementID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: announcement not found", ErrNotFound)
	}
	if err != nil {
		return fmt.Errorf("get announcement: %w", err)
	}
	if user.Role == model.RoleTeacher && announcement.CreatedBy != user.ID {
		return ErrResourceForbidden
	}
	if err := s.announcementRepo.SoftDelete(ctx, announcementID); errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: announcement not found", ErrNotFound)
	} else if err != nil {
		return fmt.Errorf("soft-delete announcement: %w", err)
	}
	return nil
}

func (s *AnnouncementService) authorizeClassTargets(ctx context.Context, user *model.User, announcement *model.Announcement) error {
	if announcement.Audience != model.AnnouncementAudienceClasses {
		if len(announcement.ClassIDs) != 0 {
			return fmt.Errorf("%w: class targets are only valid for the classes audience", ErrInvalidInput)
		}
		return nil
	}
	if len(announcement.ClassIDs) == 0 {
		return fmt.Errorf("%w: select at least one class", ErrInvalidInput)
	}
	if user.Role == model.RoleAdmin {
		return nil
	}
	sessionID, termID, err := s.activePeriod(ctx)
	if err != nil {
		return err
	}
	for _, classID := range announcement.ClassIDs {
		allowed, err := s.assignmentRepo.CanAccessClass(ctx, user.ID, classID, sessionID, termID)
		if err != nil {
			return fmt.Errorf("check teacher class assignment: %w", err)
		}
		if !allowed {
			return ErrResourceForbidden
		}
	}
	return nil
}

func (s *AnnouncementService) activePeriod(ctx context.Context) (uuid.UUID, uuid.UUID, error) {
	tx, err := s.sessionRepo.BeginTx(ctx)
	if err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("begin active period lookup: %w", err)
	}
	defer tx.Rollback()
	session, err := s.sessionRepo.GetActiveTx(ctx, tx)
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.Nil, uuid.Nil, fmt.Errorf("%w: no active academic session is configured", ErrConflict)
	}
	if err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("get active academic session: %w", err)
	}
	term, err := s.termRepo.GetActiveBySessionID(ctx, session.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.Nil, uuid.Nil, fmt.Errorf("%w: active academic session has no active term", ErrConflict)
	}
	if err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("get active academic term: %w", err)
	}
	return session.ID, term.ID, nil
}

func normalizeAnnouncement(announcement *model.Announcement) error {
	announcement.Title = strings.TrimSpace(announcement.Title)
	announcement.Message = strings.TrimSpace(announcement.Message)
	if announcement.Title == "" || announcement.Message == "" {
		return fmt.Errorf("%w: announcement title and message are required", ErrInvalidInput)
	}
	switch announcement.Audience {
	case model.AnnouncementAudienceAll, model.AnnouncementAudienceTeachers, model.AnnouncementAudienceStudents, model.AnnouncementAudienceClasses:
	default:
		return fmt.Errorf("%w: invalid announcement audience", ErrInvalidInput)
	}
	seen := make(map[uuid.UUID]struct{}, len(announcement.ClassIDs))
	for _, classID := range announcement.ClassIDs {
		if classID == uuid.Nil {
			return fmt.Errorf("%w: invalid class target", ErrInvalidInput)
		}
		if _, exists := seen[classID]; exists {
			return fmt.Errorf("%w: duplicate class target", ErrInvalidInput)
		}
		seen[classID] = struct{}{}
	}
	return nil
}
