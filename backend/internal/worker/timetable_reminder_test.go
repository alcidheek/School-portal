package worker

import (
	"context"
	"errors"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"io"
	"log"
	"testing"
	"time"
)

type reminderFinderFake struct {
	lessons []model.TimetableEntryDetails
	window  model.TimetableTimeWindow
	err     error
	calls   int
	block   bool
	started chan struct{}
}

func (f *reminderFinderFake) UpcomingLessons(ctx context.Context, w model.TimetableTimeWindow) ([]model.TimetableEntryDetails, error) {
	f.window = w
	f.calls++
	if f.block {
		if f.started != nil {
			close(f.started)
			f.started = nil
		}
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return f.lessons, f.err
}

func TestReminderCancelsInFlightQueryAndBoundsExecution(t *testing.T) {
	finder := &reminderFinderFake{block: true, started: make(chan struct{})}
	creator := &reminderCreatorFake{seen: map[uuid.UUID]bool{}}
	w, err := NewTimetableReminder(finder, creator, func(context.Context) (uuid.UUID, uuid.UUID, error) { return uuid.New(), uuid.New(), nil }, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	w.now = func() time.Time { return time.Date(2026, 10, 26, 7, 45, 0, 0, w.location) }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := finder.started
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("query did not start")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("query did not cancel")
	}
	w.timeout = 10 * time.Millisecond
	done = make(chan struct{})
	go func() { w.execute(context.Background()); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("execution was not bounded")
	}
	if creator.calls != 0 {
		t.Fatal("notified after cancellation")
	}
}

type reminderCreatorFake struct {
	seen  map[uuid.UUID]bool
	calls int
	err   error
}

func (f *reminderCreatorFake) CreateLessonReminder(ctx context.Context, l model.TimetableEntryDetails, d time.Time) (bool, error) {
	f.calls++
	if f.err != nil {
		return false, f.err
	}
	if f.seen[l.ID] {
		return false, nil
	}
	f.seen[l.ID] = true
	return true, nil
}

func TestReminderCatchUpAndRetry(t *testing.T) {
	finder := &reminderFinderFake{}
	creator := &reminderCreatorFake{seen: map[uuid.UUID]bool{}}
	session, term := uuid.New(), uuid.New()
	w, err := NewTimetableReminder(finder, creator, func(context.Context) (uuid.UUID, uuid.UUID, error) { return session, term, nil }, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 10, 26, 7, 45, 0, 0, w.location)
	w.now = func() time.Time { return now.UTC() }
	lesson := model.TimetableEntryDetails{TimetableEntry: model.TimetableEntry{ID: uuid.New(), StartTime: "08:00:00"}}
	finder.lessons = []model.TimetableEntryDetails{lesson}
	n, err := w.RunOnce(context.Background())
	if err != nil || n != 1 {
		t.Fatalf("on time: %d %v", n, err)
	}
	if finder.window.DayOfWeek != model.TimetableMonday || finder.window.StartTime != "07:45:01" || finder.window.EndTime != "08:00:01" {
		t.Fatalf("timezone/window: %+v", finder.window)
	}
	n, err = w.RunOnce(context.Background())
	if err != nil || n != 0 {
		t.Fatal("duplicate")
	}
	// Restart with no process memory; repository remains the deduplication authority.
	creator.seen = map[uuid.UUID]bool{}
	now = now.Add(7 * time.Minute)
	finder.err = errors.New("temporary database error")
	if _, err = w.RunOnce(context.Background()); err == nil {
		t.Fatal("lost failure")
	}
	finder.err = nil
	creator.err = errors.New("temporary insert error")
	if _, err = w.RunOnce(context.Background()); err == nil {
		t.Fatal("lost insert failure")
	}
	creator.err = nil
	n, err = w.RunOnce(context.Background())
	if err != nil || n != 1 {
		t.Fatalf("catch up: %d %v", n, err)
	}
	creator.seen = map[uuid.UUID]bool{}
	now = time.Date(2026, 10, 26, 8, 0, 0, 0, w.location)
	n, err = w.RunOnce(context.Background())
	if err != nil || n != 0 {
		t.Fatal("reminder after lesson started")
	}
	now = now.AddDate(0, 0, 5)
	before := finder.calls
	if _, err = w.RunOnce(context.Background()); err != nil || finder.calls != before {
		t.Fatal("weekend query")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = w.RunOnce(ctx); !errors.Is(err, context.Canceled) {
		t.Fatal("cancellation")
	}
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("shutdown blocked")
	}
	now = now.AddDate(0, 0, 2)
	session = uuid.Nil
	before = finder.calls
	if n, err = w.RunOnce(context.Background()); n != 0 || err != nil || finder.calls != before {
		t.Fatal("absent period")
	}
}
