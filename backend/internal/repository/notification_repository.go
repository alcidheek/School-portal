package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type NotificationRepository struct {
	db *sql.DB
}

func NewNotificationRepository(db *sql.DB) *NotificationRepository {
	return &NotificationRepository{db: db}
}

// CreateReminder creates one notification per teacher,
// timetable entry, and school-local lesson date.
//
// Returns true when inserted and false for duplicates.
func (r *NotificationRepository) CreateReminder(
	ctx context.Context,
	n *model.Notification,
) (bool, error) {
	if n == nil {
		return false, errors.New("notification is required")
	}

	if n.RecipientID == uuid.Nil ||
		n.Type != model.NotificationLessonReminder ||
		n.TimetableEntryID == nil ||
		*n.TimetableEntryID == uuid.Nil ||
		n.LessonDate == nil {
		return false, errors.New("invalid lesson reminder")
	}

	const query = `
		WITH eligible AS (
		 SELECT e.id FROM timetable_entries e
		 JOIN academic_sessions a ON a.id=e.academic_session_id
		 JOIN terms t ON t.id=e.term_id AND t.academic_session_id=a.id
		 JOIN users u ON u.id=e.teacher_id
		 WHERE e.id=$5 AND e.teacher_id=$1 AND e.updated_at=$7
		 AND a.is_active AND t.is_active AND u.is_active AND u.role='TEACHER'
		 AND e.day_of_week=EXTRACT(ISODOW FROM $6::date)
		 AND ($6::date + e.start_time) AT TIME ZONE 'Africa/Lagos' > clock_timestamp()
		 AND ($6::date + e.start_time) AT TIME ZONE 'Africa/Lagos' <= clock_timestamp() + INTERVAL '15 minutes'
		 FOR SHARE OF e,a,t,u
		)
		INSERT INTO notifications (
			recipient_id,
			type,
			title,
			message,
			timetable_entry_id,
			lesson_date
		)
		SELECT $1, $2, $3, $4, id, $6::date FROM eligible
		ON CONFLICT (
			recipient_id,
			timetable_entry_id,
			lesson_date,
			type
		)
		WHERE type = 'LESSON_REMINDER'
		DO NOTHING
		RETURNING id, created_at
	`

	err := r.db.QueryRowContext(
		ctx,
		query,
		n.RecipientID,
		n.Type,
		n.Title,
		n.Message,
		n.TimetableEntryID,
		n.LessonDate.Format("2006-01-02"),
		n.SourceUpdatedAt,
	).Scan(
		&n.ID,
		&n.CreatedAt,
	)

	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}

	if err != nil {
		return false, fmt.Errorf(
			"create lesson reminder: %w",
			err,
		)
	}

	return true, nil
}

// ListByRecipient retrieves the latest notifications
// belonging to a specific user.
func (r *NotificationRepository) ListByRecipient(
	ctx context.Context,
	recipientID uuid.UUID,
	limit int,
) ([]model.Notification, error) {
	if limit <= 0 {
		limit = 20
	}

	if limit > 100 {
		limit = 100
	}

	const query = `
		SELECT
			id,
			announcement_id,
			recipient_id,
			type,
			title,
			message,
			timetable_entry_id,
			lesson_date,
			created_at,
			read_at
		FROM notifications
		WHERE recipient_id = $1
		ORDER BY created_at DESC, id DESC
		LIMIT $2
	`

	rows, err := r.db.QueryContext(
		ctx,
		query,
		recipientID,
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf(
			"list notifications: %w",
			err,
		)
	}
	defer rows.Close()

	notifications := make([]model.Notification, 0)

	for rows.Next() {
		var n model.Notification
		var announcementID uuid.NullUUID
		var timetableID uuid.NullUUID
		var lessonDate sql.NullTime
		var readAt sql.NullTime

		if err := rows.Scan(
			&n.ID,
			&announcementID,
			&n.RecipientID,
			&n.Type,
			&n.Title,
			&n.Message,
			&timetableID,
			&lessonDate,
			&n.CreatedAt,
			&readAt,
		); err != nil {
			return nil, fmt.Errorf(
				"scan notification: %w",
				err,
			)
		}

		if announcementID.Valid {
			id := announcementID.UUID
			n.AnnouncementID = &id
		}

		if timetableID.Valid {
			id := timetableID.UUID
			n.TimetableEntryID = &id
		}

		if lessonDate.Valid {
			date := lessonDate.Time
			n.LessonDate = &date
		}

		if readAt.Valid {
			readTime := readAt.Time
			n.ReadAt = &readTime
		}

		notifications = append(notifications, n)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf(
			"iterate notifications: %w",
			err,
		)
	}

	return notifications, nil
}

// CountUnread returns the number of unread
// notifications belonging to a user.
func (r *NotificationRepository) CountUnread(
	ctx context.Context,
	recipientID uuid.UUID,
) (int64, error) {
	const query = `
		SELECT COUNT(*)
		FROM notifications
		WHERE recipient_id = $1
		  AND read_at IS NULL
	`

	var count int64

	err := r.db.QueryRowContext(
		ctx,
		query,
		recipientID,
	).Scan(&count)

	if err != nil {
		return 0, fmt.Errorf(
			"count unread notifications: %w",
			err,
		)
	}

	return count, nil
}

// MarkAsRead marks a notification as read only
// when it belongs to the specified recipient.
func (r *NotificationRepository) MarkAsRead(
	ctx context.Context,
	notificationID uuid.UUID,
	recipientID uuid.UUID,
) (bool, error) {
	const query = `
		UPDATE notifications
		SET read_at = COALESCE(read_at, NOW())
		WHERE id = $1
		  AND recipient_id = $2
	`

	result, err := r.db.ExecContext(
		ctx,
		query,
		notificationID,
		recipientID,
	)
	if err != nil {
		return false, fmt.Errorf(
			"mark notification as read: %w",
			err,
		)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("get affected rows: %w", err)
	}

	return rowsAffected > 0, nil
}

// MarkAllAsRead marks all unread notifications
// belonging to a recipient as read.
func (r *NotificationRepository) MarkAllAsRead(
	ctx context.Context,
	recipientID uuid.UUID,
) (int64, error) {
	const query = `
		UPDATE notifications
		SET read_at = NOW()
		WHERE recipient_id = $1
		  AND read_at IS NULL
	`

	result, err := r.db.ExecContext(
		ctx,
		query,
		recipientID,
	)
	if err != nil {
		return 0, fmt.Errorf(
			"mark all notifications as read: %w",
			err,
		)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("get affected rows: %w", err)
	}

	return rowsAffected, nil
}

// DeleteOldRead removes read notifications
// older than the supplied cutoff.
func (r *NotificationRepository) DeleteOldRead(
	ctx context.Context,
	before time.Time,
) (int64, error) {
	const query = `
		DELETE FROM notifications
		WHERE read_at IS NOT NULL
		  AND created_at < $1
	`

	result, err := r.db.ExecContext(
		ctx,
		query,
		before,
	)
	if err != nil {
		return 0, fmt.Errorf(
			"delete old read notifications: %w",
			err,
		)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("get affected rows: %w", err)
	}

	return rowsAffected, nil
}
