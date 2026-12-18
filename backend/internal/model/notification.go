package model

import (
	"time"

	"github.com/google/uuid"
)

// NotificationType identifies the event that generated
// a notification.
type NotificationType string

const (
	NotificationLessonReminder NotificationType = "LESSON_REMINDER"
	NotificationAnnouncement   NotificationType = "ANNOUNCEMENT"
)

// Notification represents a persistent in-app message
// belonging to a particular user.
type Notification struct {
	ID             uuid.UUID  `json:"id"`
	AnnouncementID *uuid.UUID `json:"announcement_id,omitempty"`
	// Source revision prevents insertion from an obsolete timetable snapshot.
	SourceUpdatedAt time.Time `json:"-"`

	// The user receiving the notification.
	RecipientID uuid.UUID `json:"recipient_id"`

	// The type of notification.
	Type NotificationType `json:"type"`

	// Notification content.
	Title   string `json:"title"`
	Message string `json:"message"`

	// The timetable entry responsible for a lesson reminder.
	TimetableEntryID *uuid.UUID `json:"timetable_entry_id,omitempty"`

	// The school-local calendar date of the lesson.
	// Nil for notifications unrelated to lessons.
	LessonDate *time.Time `json:"lesson_date,omitempty"`

	// When the notification was created.
	CreatedAt time.Time `json:"created_at"`

	// Nil means the user has not read the notification.
	ReadAt *time.Time `json:"read_at,omitempty"`
}
