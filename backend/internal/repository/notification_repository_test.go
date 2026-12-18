package repository

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestNotificationRepositoryIntegration(t *testing.T) {
	f := timetableSeed(t)
	ctx := context.Background()
	loc, err := time.LoadLocation("Africa/Lagos")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().In(loc)
	if now.Weekday() == time.Saturday || now.Weekday() == time.Sunday || now.Hour() == 23 {
		t.Skip("reminder insertion requires a school weekday with a same-day future lesson")
	}
	entry := f.entry()
	entry.DayOfWeek = model.TimetableWeekday(now.Weekday())
	entry.StartTime = now.Add(10 * time.Minute).Format("15:04:05")
	entry.EndTime = now.Add(20 * time.Minute).Format("15:04:05")
	if err := f.repo.Create(ctx, &entry); err != nil {
		t.Fatal(err)
	}
	repo := NewNotificationRepository(f.db)
	date := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	reminder := func() *model.Notification {
		return &model.Notification{RecipientID: f.teacher, Type: model.NotificationLessonReminder, Title: "Upcoming Class Reminder", Message: "Lesson starts at " + entry.StartTime, TimetableEntryID: &entry.ID, LessonDate: &date, SourceUpdatedAt: entry.UpdatedAt}
	}
	var inserted atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := repo.CreateReminder(ctx, reminder())
			if err != nil {
				t.Error(err)
			}
			if ok {
				inserted.Add(1)
			}
		}()
	}
	wg.Wait()
	if inserted.Load() != 1 {
		t.Fatalf("concurrent inserts: %d", inserted.Load())
	}
	list, err := repo.ListByRecipient(ctx, f.teacher, 20)
	if err != nil || len(list) != 1 {
		t.Fatalf("list: %+v %v", list, err)
	}
	n := list[0]
	if n.ReadAt != nil || n.TimetableEntryID == nil || *n.TimetableEntryID != entry.ID || n.LessonDate == nil || n.LessonDate.Format(time.DateOnly) != date.Format(time.DateOnly) {
		t.Fatalf("nullable/date scan: %+v", n)
	}
	if count, err := repo.CountUnread(ctx, f.teacher); err != nil || count != 1 {
		t.Fatalf("count: %d %v", count, err)
	}
	if ok, err := repo.MarkAsRead(ctx, n.ID, f.otherTeacher); err != nil || ok {
		t.Fatalf("ownership: %v %v", ok, err)
	}
	if count, err := repo.MarkAllAsRead(ctx, f.otherTeacher); err != nil || count != 0 {
		t.Fatalf("mark all ownership: %d %v", count, err)
	}
	for i := 0; i < 2; i++ {
		if ok, err := repo.MarkAsRead(ctx, n.ID, f.teacher); err != nil || !ok {
			t.Fatalf("idempotent read: %v %v", ok, err)
		}
	}
	if count, err := repo.CountUnread(ctx, f.teacher); err != nil || count != 0 {
		t.Fatalf("read count: %d %v", count, err)
	}
	list, err = repo.ListByRecipient(ctx, f.teacher, 20)
	if err != nil || list[0].ReadAt == nil {
		t.Fatalf("read timestamp: %+v %v", list, err)
	}
	// An edit invalidates the old future message. An old worker snapshot cannot
	// recreate it; the new revision can create a replacement.
	stale := reminder()
	entry.StartTime = now.Add(11 * time.Minute).Format("15:04:05")
	if err := f.repo.Update(ctx, &entry); err != nil {
		t.Fatal(err)
	}
	if ok, err := repo.CreateReminder(ctx, stale); err != nil || ok {
		t.Fatalf("stale revision: %v %v", ok, err)
	}
	list, err = repo.ListByRecipient(ctx, f.teacher, 20)
	if err != nil || len(list) != 0 {
		t.Fatalf("stale message remained: %+v %v", list, err)
	}
	if ok, err := repo.CreateReminder(ctx, reminder()); err != nil || !ok {
		t.Fatalf("edited lesson: %v %v", ok, err)
	}
	entry.TeacherID, entry.SubjectID = f.otherTeacher, f.otherSubject
	if err := f.repo.Update(ctx, &entry); err != nil {
		t.Fatal(err)
	}
	if ok, err := repo.CreateReminder(ctx, reminder()); err != nil || ok {
		t.Fatalf("old teacher: %v %v", ok, err)
	}
	reassigned := reminder()
	reassigned.RecipientID = f.otherTeacher
	if ok, err := repo.CreateReminder(ctx, reassigned); err != nil || !ok {
		t.Fatalf("reassignment: %v %v", ok, err)
	}
	if _, err := f.db.Exec(`UPDATE terms SET is_active=false WHERE id=$1`, f.term); err != nil {
		t.Fatal(err)
	}
	if ok, err := repo.CreateReminder(ctx, reassigned); err != nil || ok {
		t.Fatalf("inactive period: %v %v", ok, err)
	}
	if count, err := repo.CountUnread(ctx, f.otherTeacher); err != nil || count != 0 {
		t.Fatalf("inactive invalidation: %d %v", count, err)
	}
	if _, err := f.db.Exec(`UPDATE terms SET is_active=true WHERE id=$1`, f.term); err != nil {
		t.Fatal(err)
	}
	if ok, err := repo.CreateReminder(ctx, reassigned); err != nil || !ok {
		t.Fatalf("reactivated period: %v %v", ok, err)
	}
	if err := f.repo.Delete(ctx, entry.ID); err != nil {
		t.Fatal(err)
	}
	if count, err := repo.CountUnread(ctx, f.otherTeacher); err != nil || count != 0 {
		t.Fatalf("reassigned cascade: %d %v", count, err)
	}
	list, err = repo.ListByRecipient(ctx, f.teacher, 20)
	if err != nil || len(list) != 0 {
		t.Fatalf("cascade: %+v %v", list, err)
	}
	if ok, err := repo.CreateReminder(ctx, reminder()); err != nil || ok {
		t.Fatalf("deleted entry: %v %v", ok, err)
	}
	if ok, err := repo.MarkAsRead(ctx, uuid.New(), f.teacher); err != nil || ok {
		t.Fatal("missing notification")
	}
}
