package model

import (
	"time"

	"github.com/google/uuid"
)

type AnnouncementAudience string

const (
	AnnouncementAudienceAll      AnnouncementAudience = "ALL"
	AnnouncementAudienceTeachers AnnouncementAudience = "TEACHERS"
	AnnouncementAudienceStudents AnnouncementAudience = "STUDENTS"
	AnnouncementAudienceClasses  AnnouncementAudience = "CLASSES"
)

type Announcement struct {
	ID          uuid.UUID            `json:"id"`
	CreatedBy   uuid.UUID            `json:"created_by"`
	Title       string               `json:"title"`
	Message     string               `json:"message"`
	Audience    AnnouncementAudience `json:"audience"`
	ClassIDs    []uuid.UUID          `json:"class_ids,omitempty"`
	CreatedAt   time.Time            `json:"created_at"`
	PublishedAt *time.Time           `json:"published_at,omitempty"`
	DeletedAt   *time.Time           `json:"deleted_at,omitempty"`
}

// StudentAnnouncement is a published announcement visible to a student.
type StudentAnnouncement struct {
	ID             uuid.UUID  `json:"id"`
	NotificationID *uuid.UUID `json:"notification_id,omitempty"`
	Title          string     `json:"title"`
	Message        string     `json:"message"`
	PublishedAt    time.Time  `json:"published_at"`
	ReadAt         *time.Time `json:"read_at,omitempty"`
}

// StudentAnnouncementFilter contains validated recipient-feed options.
// Student identity is supplied separately from authentication.
type StudentAnnouncementFilter struct {
	Status   string
	Search   string
	Page     int
	PageSize int
}

type StudentAnnouncementCounts struct {
	All    int64 `json:"all"`
	Unread int64 `json:"unread"`
	Read   int64 `json:"read"`
}

type StudentAnnouncementPage struct {
	Announcements []StudentAnnouncement     `json:"announcements"`
	Counts        StudentAnnouncementCounts `json:"counts"`
	Total         int64                     `json:"total"`
	Page          int                       `json:"page"`
	PageSize      int                       `json:"page_size"`
}
