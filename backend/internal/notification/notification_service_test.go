package notification

import (
	"context"
	"errors"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"strings"
	"testing"
	"time"
)

type notificationStoreFake struct {
	reminder  *model.Notification
	found     bool
	recipient uuid.UUID
	calls     int
}

func (f *notificationStoreFake) CreateReminder(_ context.Context, n *model.Notification) (bool, error) {
	f.reminder = n
	return true, nil
}
func (f *notificationStoreFake) ListByRecipient(_ context.Context, id uuid.UUID, _ int) ([]model.Notification, error) {
	f.recipient = id
	f.calls++
	return []model.Notification{}, nil
}
func (f *notificationStoreFake) CountUnread(_ context.Context, id uuid.UUID) (int64, error) {
	f.recipient = id
	f.calls++
	return 0, nil
}
func (f *notificationStoreFake) MarkAsRead(_ context.Context, _ uuid.UUID, id uuid.UUID) (bool, error) {
	f.recipient = id
	f.calls++
	return f.found, nil
}
func (f *notificationStoreFake) MarkAllAsRead(_ context.Context, id uuid.UUID) (int64, error) {
	f.recipient = id
	f.calls++
	return 0, nil
}

func TestNotificationServiceReminderAndOwnership(t *testing.T) {
	ctx := context.Background()
	repo := &notificationStoreFake{}
	s, err := NewService(repo)
	if err != nil {
		t.Fatal(err)
	}
	teacher := uuid.New()
	revision := time.Now()
	lesson := model.TimetableEntryDetails{TimetableEntry: model.TimetableEntry{ID: uuid.New(), TeacherID: teacher, DayOfWeek: model.TimetableMonday, StartTime: "08:00:00", UpdatedAt: revision}, SubjectName: "Mathematics", ClassName: "JSS 1A"}
	// Sunday UTC is Monday in Lagos; persisted date must be the school date.
	date := time.Date(2026, 10, 25, 23, 30, 0, 0, time.UTC)
	if ok, err := s.CreateLessonReminder(ctx, lesson, date); err != nil || !ok {
		t.Fatalf("create: %v %v", ok, err)
	}
	n := repo.reminder
	if n.RecipientID != teacher || n.SourceUpdatedAt != revision || n.LessonDate.Format(time.DateOnly) != "2026-10-26" || !strings.Contains(n.Message, "8:00 AM") || strings.Contains(n.Message, "15 minutes") {
		t.Fatalf("reminder: %+v", n)
	}
	lesson.DayOfWeek = model.TimetableTuesday
	if _, err := s.CreateLessonReminder(ctx, lesson, date); !errors.Is(err, ErrInvalidReminder) {
		t.Fatal("wrong weekday accepted")
	}
	lesson.DayOfWeek = model.TimetableMonday
	lesson.TeacherID = uuid.Nil
	if _, err := s.CreateLessonReminder(ctx, lesson, date); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatal("invalid teacher accepted")
	}
	if err := s.MarkRead(ctx, teacher, uuid.New()); !errors.Is(err, ErrNotFound) || repo.recipient != teacher {
		t.Fatal("ownership/missing")
	}
	repo.found = true
	if err := s.MarkRead(ctx, teacher, uuid.New()); err != nil {
		t.Fatal(err)
	}
	before := repo.calls
	if _, err := s.List(ctx, uuid.Nil, 20); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatal("invalid list identity")
	}
	if _, err := s.UnreadCount(ctx, uuid.Nil); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatal("invalid count identity")
	}
	if _, err := s.MarkAllRead(ctx, uuid.Nil); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatal("invalid mark all identity")
	}
	if err := s.MarkRead(ctx, uuid.Nil, uuid.New()); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatal("invalid mark identity")
	}
	if repo.calls != before {
		t.Fatal("invalid identity reached storage")
	}
}
