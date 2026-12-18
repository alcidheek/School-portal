package worker

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

// upcomingLessonFinder reuses the existing timetable service.
type upcomingLessonFinder interface {
	UpcomingLessons(
		context.Context,
		model.TimetableTimeWindow,
	) ([]model.TimetableEntryDetails, error)
}

// lessonReminderCreator is implemented by notification.Service.
type lessonReminderCreator interface {
	CreateLessonReminder(
		context.Context,
		model.TimetableEntryDetails,
		time.Time,
	) (bool, error)
}

// TimetablePeriodResolver provides the current active
// academic session and term.
type TimetablePeriodResolver func(
	context.Context,
) (uuid.UUID, uuid.UUID, error)

// reminderLogger matches the application's existing logger.
type reminderLogger interface {
	Printf(string, ...any)
}

// TimetableReminder periodically checks for upcoming
// lessons and creates persistent in-app notifications.
type TimetableReminder struct {
	timetable upcomingLessonFinder
	notifier  lessonReminderCreator
	period    TimetablePeriodResolver
	logger    reminderLogger

	location *time.Location
	interval time.Duration
	timeout  time.Duration

	now func() time.Time
}

// NewTimetableReminder builds the reminder worker.
// It does not start a background goroutine.
func NewTimetableReminder(
	timetable upcomingLessonFinder,
	notifier lessonReminderCreator,
	period TimetablePeriodResolver,
	logger reminderLogger,
) (*TimetableReminder, error) {
	if timetable == nil ||
		notifier == nil ||
		period == nil ||
		logger == nil {
		return nil, errors.New(
			"timetable reminder dependencies are required",
		)
	}

	location, err := time.LoadLocation("Africa/Lagos")
	if err != nil {
		return nil, fmt.Errorf(
			"load school timezone: %w",
			err,
		)
	}

	return &TimetableReminder{
		timetable: timetable,
		notifier:  notifier,
		period:    period,
		logger:    logger,
		location:  location,
		interval:  time.Minute,
		timeout:   30 * time.Second,
		now:       time.Now,
	}, nil
}

// Run starts the reminder loop.
//
// Runs immediately on startup, then once per minute.
// Each execution finishes before another begins.
func (w *TimetableReminder) Run(ctx context.Context) {
	if ctx.Err() != nil {
		return
	}

	w.execute(ctx)

	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return

		case <-ticker.C:
			if ctx.Err() != nil {
				return
			}

			w.execute(ctx)
		}
	}
}

// execute applies a timeout to each worker execution.
func (w *TimetableReminder) execute(ctx context.Context) {
	runCtx, cancel := context.WithTimeout(
		ctx,
		w.timeout,
	)
	defer cancel()

	created, err := w.RunOnce(runCtx)

	if ctx.Err() != nil {
		return
	}

	if err != nil {
		w.logger.Printf(
			"Timetable reminder worker failed: %v",
			err,
		)
		return
	}

	if created > 0 {
		w.logger.Printf(
			"Timetable reminders created: %d",
			created,
		)
	}
}

// RunOnce performs one reminder check.
// Exported to allow direct testing without a ticker.
func (w *TimetableReminder) RunOnce(
	ctx context.Context,
) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}

	now := w.now().In(w.location)

	// Re-query the entire remaining lead window on every run. Database uniqueness
	// makes retries safe across restarts and instances. Catch-up stops at start.
	target := now.Add(15 * time.Minute)
	endOfDay := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, w.location)
	if target.After(endOfDay) {
		target = endOfDay.Add(-time.Second)
	}

	// Weekly timetable currently supports Monday-Friday.
	weekday := now.Weekday()

	if weekday == time.Saturday ||
		weekday == time.Sunday {
		return 0, nil
	}

	// Resolve the active academic period using the
	// existing academic lifecycle implementation.
	sessionID, termID, err := w.period(ctx)
	if err != nil {
		return 0, fmt.Errorf(
			"resolve active academic period: %w",
			err,
		)
	}

	if sessionID == uuid.Nil || termID == uuid.Nil {
		return 0, nil
	}

	window := model.TimetableTimeWindow{
		AcademicSessionID: sessionID,
		TermID:            termID,
		DayOfWeek: model.TimetableWeekday(
			weekday,
		),
		StartTime: now.Add(time.Second).Truncate(time.Second).Format("15:04:05"),
		EndTime:   target.Add(time.Second).Truncate(time.Second).Format("15:04:05"),
	}

	// TimetableTimeWindow represents times within a
	// single day. Do not query across midnight.
	if !target.After(now) {
		return 0, nil
	}

	lessons, err := w.timetable.UpcomingLessons(
		ctx,
		window,
	)
	if err != nil {
		return 0, fmt.Errorf(
			"retrieve upcoming lessons: %w",
			err,
		)
	}

	created := 0

	for _, lesson := range lessons {
		if err := ctx.Err(); err != nil {
			return created, err
		}
		start, err := time.ParseInLocation("2006-01-02 15:04:05", now.Format(time.DateOnly)+" "+lesson.StartTime, w.location)
		if err != nil {
			return created, err
		}
		if !start.After(w.now()) || start.After(target) {
			continue
		}

		inserted, err := w.notifier.CreateLessonReminder(
			ctx,
			lesson,
			target,
		)
		if err != nil {
			return created, fmt.Errorf(
				"create reminder for lesson %s: %w",
				lesson.ID,
				err,
			)
		}

		if inserted {
			created++
		}
	}

	return created, nil
}
