package notification

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

var (
	ErrInvalidRecipient = errors.New("invalid notification recipient")
	ErrInvalidReminder  = errors.New("invalid lesson reminder")
	ErrNotFound         = errors.New("notification not found")
)

// Repository defines the notification storage operations
// required by this service.
type Repository interface {
	CreateReminder(
		context.Context,
		*model.Notification,
	) (bool, error)

	ListByRecipient(
		context.Context,
		uuid.UUID,
		int,
	) ([]model.Notification, error)

	CountUnread(
		context.Context,
		uuid.UUID,
	) (int64, error)

	MarkAsRead(
		context.Context,
		uuid.UUID,
		uuid.UUID,
	) (bool, error)

	MarkAllAsRead(
		context.Context,
		uuid.UUID,
	) (int64, error)
}

type Service struct {
	repository Repository
	location   *time.Location
}

func NewService(repository Repository) (*Service, error) {
	if repository == nil {
		return nil, errors.New("notification repository is required")
	}

	location, err := time.LoadLocation("Africa/Lagos")
	if err != nil {
		return nil, fmt.Errorf("load school timezone: %w", err)
	}

	return &Service{
		repository: repository,
		location:   location,
	}, nil
}

// CreateLessonReminder creates a persistent notification
// for one occurrence of a recurring timetable lesson.
//
// It is safe to call repeatedly because the repository
// uses a database-level uniqueness constraint.
func (s *Service) CreateLessonReminder(
	ctx context.Context,
	lesson model.TimetableEntryDetails,
	lessonDate time.Time,
) (bool, error) {
	if lesson.TeacherID == uuid.Nil {
		return false, ErrInvalidRecipient
	}

	if lesson.ID == uuid.Nil ||
		lesson.DayOfWeek < model.TimetableMonday ||
		lesson.DayOfWeek > model.TimetableFriday {
		return false, ErrInvalidReminder
	}

	if strings.TrimSpace(lesson.SubjectName) == "" ||
		strings.TrimSpace(lesson.ClassName) == "" {
		return false, ErrInvalidReminder
	}

	localDate := lessonDate.In(s.location)

	// Ensure the reminder belongs to the correct
	// weekday of the recurring timetable.
	if int(localDate.Weekday()) != int(lesson.DayOfWeek) {
		return false, ErrInvalidReminder
	}

	lessonStart, err := time.Parse("15:04:05", lesson.StartTime)
	if err != nil {
		return false, fmt.Errorf(
			"invalid lesson start time: %w",
			err,
		)
	}

	startTime := time.Date(
		localDate.Year(),
		localDate.Month(),
		localDate.Day(),
		lessonStart.Hour(),
		lessonStart.Minute(),
		lessonStart.Second(),
		0,
		s.location,
	)

	title := "Upcoming Class Reminder"

	message := fmt.Sprintf(
		"Your %s lesson with %s starts at %s.",
		lesson.SubjectName,
		lesson.ClassName,
		startTime.Format("3:04 PM"),
	)

	// Store the school-local calendar date.
	occurrenceDate := time.Date(
		localDate.Year(),
		localDate.Month(),
		localDate.Day(),
		0, 0, 0, 0,
		s.location,
	)

	entryID := lesson.ID

	reminder := &model.Notification{
		RecipientID:      lesson.TeacherID,
		SourceUpdatedAt:  lesson.UpdatedAt,
		Type:             model.NotificationLessonReminder,
		Title:            title,
		Message:          message,
		TimetableEntryID: &entryID,
		LessonDate:       &occurrenceDate,
	}

	return s.repository.CreateReminder(ctx, reminder)
}

// List returns notifications belonging to a user.
func (s *Service) List(
	ctx context.Context,
	recipientID uuid.UUID,
	limit int,
) ([]model.Notification, error) {
	if recipientID == uuid.Nil {
		return nil, ErrInvalidRecipient
	}

	return s.repository.ListByRecipient(ctx, recipientID, limit)
}

// UnreadCount returns the number of unread notifications.
func (s *Service) UnreadCount(
	ctx context.Context,
	recipientID uuid.UUID,
) (int64, error) {
	if recipientID == uuid.Nil {
		return 0, ErrInvalidRecipient
	}

	return s.repository.CountUnread(ctx, recipientID)
}

// MarkRead marks one notification as read.
func (s *Service) MarkRead(
	ctx context.Context,
	recipientID uuid.UUID,
	notificationID uuid.UUID,
) error {
	if recipientID == uuid.Nil || notificationID == uuid.Nil {
		return ErrInvalidRecipient
	}

	found, err := s.repository.MarkAsRead(
		ctx,
		notificationID,
		recipientID,
	)
	if err != nil {
		return err
	}

	if !found {
		return ErrNotFound
	}

	return nil
}

// MarkAllRead marks all notifications for a user as read.
func (s *Service) MarkAllRead(
	ctx context.Context,
	recipientID uuid.UUID,
) (int64, error) {
	if recipientID == uuid.Nil {
		return 0, ErrInvalidRecipient
	}

	return s.repository.MarkAllAsRead(ctx, recipientID)
}
