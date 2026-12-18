package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

type AnnouncementRepository struct {
	db *sql.DB
}

func NewAnnouncementRepository(db *sql.DB) *AnnouncementRepository {
	return &AnnouncementRepository{db: db}
}

// CreateDraft persists a draft and its optional class targets atomically.
func (r *AnnouncementRepository) CreateDraft(ctx context.Context, announcement *model.Announcement) error {
	if announcement == nil {
		return fmt.Errorf("announcement is required")
	}
	if announcement.ID == uuid.Nil {
		announcement.ID = uuid.New()
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin announcement creation: %w", err)
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, `
		INSERT INTO announcements (id, created_by, title, message, audience)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING created_at`,
		announcement.ID, announcement.CreatedBy, announcement.Title,
		announcement.Message, announcement.Audience,
	).Scan(&announcement.CreatedAt)
	if err != nil {
		return fmt.Errorf("create announcement draft: %w", err)
	}
	if err = replaceAnnouncementTargets(ctx, tx, announcement.ID, announcement.ClassIDs); err != nil {
		return err
	}
	return tx.Commit()
}

// List returns all non-deleted announcements, including drafts for management.
func (r *AnnouncementRepository) List(ctx context.Context) ([]model.Announcement, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, created_by, title, message, audience, created_at, published_at, deleted_at
		FROM announcements
		WHERE deleted_at IS NULL
		ORDER BY created_at DESC, id DESC`)
	if err != nil {
		return nil, fmt.Errorf("list announcements: %w", err)
	}
	defer rows.Close()

	announcements := make([]model.Announcement, 0)
	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var announcement model.Announcement
		var publishedAt, deletedAt sql.NullTime
		if err := rows.Scan(&announcement.ID, &announcement.CreatedBy, &announcement.Title,
			&announcement.Message, &announcement.Audience, &announcement.CreatedAt,
			&publishedAt, &deletedAt); err != nil {
			return nil, fmt.Errorf("scan announcement: %w", err)
		}
		if publishedAt.Valid {
			announcement.PublishedAt = &publishedAt.Time
		}
		if deletedAt.Valid {
			announcement.DeletedAt = &deletedAt.Time
		}
		ids = append(ids, announcement.ID)
		announcements = append(announcements, announcement)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate announcements: %w", err)
	}
	if err := loadAnnouncementTargets(ctx, r.db, announcements, ids); err != nil {
		return nil, err
	}
	return announcements, nil
}

// GetByID returns a non-deleted announcement, including its class targets.
func (r *AnnouncementRepository) GetByID(ctx context.Context, id uuid.UUID) (*model.Announcement, error) {
	var announcement model.Announcement
	var publishedAt, deletedAt sql.NullTime
	err := r.db.QueryRowContext(ctx, `
		SELECT id, created_by, title, message, audience, created_at, published_at, deleted_at
		FROM announcements
		WHERE id = $1 AND deleted_at IS NULL`, id).Scan(
		&announcement.ID, &announcement.CreatedBy, &announcement.Title,
		&announcement.Message, &announcement.Audience, &announcement.CreatedAt,
		&publishedAt, &deletedAt,
	)
	if err != nil {
		return nil, err
	}
	if publishedAt.Valid {
		announcement.PublishedAt = &publishedAt.Time
	}
	if deletedAt.Valid {
		announcement.DeletedAt = &deletedAt.Time
	}
	withTargets := []model.Announcement{announcement}
	if err := loadAnnouncementTargets(ctx, r.db, withTargets, []uuid.UUID{id}); err != nil {
		return nil, err
	}
	announcement.ClassIDs = withTargets[0].ClassIDs
	return &announcement, nil
}

// UpdateDraft replaces draft content and class targets atomically.
func (r *AnnouncementRepository) UpdateDraft(ctx context.Context, announcement *model.Announcement) error {
	if announcement == nil {
		return fmt.Errorf("announcement is required")
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin announcement update: %w", err)
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, `
		UPDATE announcements
		SET title = $2, message = $3, audience = $4
		WHERE id = $1 AND published_at IS NULL AND deleted_at IS NULL
		RETURNING created_at`,
		announcement.ID, announcement.Title, announcement.Message, announcement.Audience,
	).Scan(&announcement.CreatedAt)
	if err != nil {
		return fmt.Errorf("update announcement draft: %w", err)
	}
	if err = replaceAnnouncementTargets(ctx, tx, announcement.ID, announcement.ClassIDs); err != nil {
		return err
	}
	return tx.Commit()
}

// ListForStudent preserves the Dashboard's latest-20 announcement feed.
func (r *AnnouncementRepository) ListForStudent(
	ctx context.Context,
	studentID uuid.UUID,
) ([]model.StudentAnnouncement, error) {
	page, err := r.ListForStudentPage(ctx, studentID, model.StudentAnnouncementFilter{
		Status: "all", Page: 1, PageSize: 20,
	})
	if err != nil {
		return nil, err
	}
	return page.Announcements, nil
}

// ListForStudentPage reads delivered announcements and counts in one snapshot.
func (r *AnnouncementRepository) ListForStudentPage(
	ctx context.Context,
	studentID uuid.UUID,
	filter model.StudentAnnouncementFilter,
) (*model.StudentAnnouncementPage, error) {
	if studentID == uuid.Nil || filter.Page < 1 || filter.Page > 1000000 ||
		filter.PageSize < 1 || filter.PageSize > 100 {
		return nil, fmt.Errorf("invalid student announcement pagination")
	}
	if filter.Status != "all" && filter.Status != "unread" && filter.Status != "read" {
		return nil, fmt.Errorf("invalid student announcement status")
	}

	const query = `
		WITH delivered AS (
			SELECT a.id, a.title, a.message, a.published_at,
			       n.id AS notification_id, n.read_at
			FROM announcements a
			JOIN notifications n
			  ON n.announcement_id = a.id
			  AND n.recipient_id = $1
			  AND n.type = 'ANNOUNCEMENT'
			WHERE a.published_at IS NOT NULL AND a.deleted_at IS NULL
			  AND EXISTS (
			    SELECT 1
			    FROM student_enrollments e
			    JOIN users u ON u.id = e.student_id
			    JOIN academic_sessions s
			      ON s.id = e.academic_session_id AND s.is_active
			    JOIN terms t ON t.id = e.term_id
			      AND t.academic_session_id = s.id AND t.is_active
			    WHERE e.student_id = $1
			      AND u.role = 'STUDENT' AND u.is_active
			      AND (
			        a.audience IN ('ALL', 'STUDENTS')
			        OR (a.audience = 'CLASSES' AND EXISTS (
			          SELECT 1 FROM announcement_targets target
			          WHERE target.announcement_id = a.id
			            AND target.class_id = e.class_id
			        ))
			      )
			  )
		),
		counts AS (
			SELECT COUNT(*) AS all_count,
			       COUNT(*) FILTER (WHERE read_at IS NULL) AS unread_count,
			       COUNT(*) FILTER (WHERE read_at IS NOT NULL) AS read_count
			FROM delivered
		),
		filtered AS (
			SELECT *
			FROM delivered
			WHERE ($2 = 'all'
			       OR ($2 = 'unread' AND read_at IS NULL)
			       OR ($2 = 'read' AND read_at IS NOT NULL))
			  AND ($3 = ''
			       OR strpos(lower(title), lower($3)) > 0
			       OR strpos(lower(message), lower($3)) > 0)
		),
		page_items AS (
			SELECT *
			FROM filtered
			ORDER BY published_at DESC, id DESC
			LIMIT $4 OFFSET $5
		)
		SELECT counts.all_count, counts.unread_count, counts.read_count,
		       totals.total, item.id, item.title, item.message,
		       item.published_at, item.notification_id, item.read_at
		FROM counts
		CROSS JOIN (SELECT COUNT(*) AS total FROM filtered) totals
		LEFT JOIN page_items item ON TRUE
		ORDER BY item.published_at DESC, item.id DESC
	`
	rows, err := r.db.QueryContext(
		ctx, query, studentID, filter.Status, filter.Search,
		filter.PageSize, (filter.Page-1)*filter.PageSize,
	)
	if err != nil {
		return nil, fmt.Errorf("list student announcement page: %w", err)
	}
	defer rows.Close()

	result := &model.StudentAnnouncementPage{
		Announcements: make([]model.StudentAnnouncement, 0),
		Page:          filter.Page,
		PageSize:      filter.PageSize,
	}
	for rows.Next() {
		var id, notificationID uuid.NullUUID
		var title, message sql.NullString
		var publishedAt, readAt sql.NullTime
		if err := rows.Scan(
			&result.Counts.All, &result.Counts.Unread, &result.Counts.Read,
			&result.Total, &id, &title, &message,
			&publishedAt, &notificationID, &readAt,
		); err != nil {
			return nil, fmt.Errorf("scan student announcement page: %w", err)
		}
		if !id.Valid {
			continue
		}
		item := model.StudentAnnouncement{
			ID:             id.UUID,
			NotificationID: &notificationID.UUID,
			Title:          title.String,
			Message:        message.String,
			PublishedAt:    publishedAt.Time,
		}
		if readAt.Valid {
			item.ReadAt = &readAt.Time
		}
		result.Announcements = append(result.Announcements, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate student announcement page: %w", err)
	}
	return result, nil
}

func announcementRecipientSelect(audienceParam string) string {
	return `
		SELECT DISTINCT u.id AS recipient_id
		FROM users u
		WHERE u.is_active AND (
			(` + audienceParam + `::text = 'ALL' AND u.role IN ('TEACHER', 'STUDENT')
				AND (u.role <> 'STUDENT' OR EXISTS (
					SELECT 1 FROM student_enrollments e
					JOIN academic_sessions s ON s.id = e.academic_session_id AND s.is_active
					JOIN terms t ON t.id = e.term_id AND t.is_active
					WHERE e.student_id = u.id)))
			OR (` + audienceParam + `::text = 'TEACHERS' AND u.role = 'TEACHER')
			OR (` + audienceParam + `::text = 'STUDENTS' AND u.role = 'STUDENT' AND EXISTS (
				SELECT 1 FROM student_enrollments e
				JOIN academic_sessions s ON s.id = e.academic_session_id AND s.is_active
				JOIN terms t ON t.id = e.term_id AND t.is_active
				WHERE e.student_id = u.id))
			OR (` + audienceParam + `::text = 'CLASSES' AND u.role = 'STUDENT' AND EXISTS (
				SELECT 1 FROM announcement_targets a
				JOIN student_enrollments e ON e.class_id = a.class_id
				JOIN academic_sessions s ON s.id = e.academic_session_id AND s.is_active
				JOIN terms t ON t.id = e.term_id AND t.is_active
				WHERE a.announcement_id = $1::uuid AND e.student_id = u.id))
		)`
}

// Publish sets the publication time and delivers recipient notifications in one transaction.
func (r *AnnouncementRepository) Publish(ctx context.Context, id uuid.UUID) error {
	log.Printf("INFO announcement_transaction_begin_started announcement_id=%s", id)
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		logAnnouncementPublishDBError(id, "transaction_begin", err)
		return fmt.Errorf("begin announcement publication: %w", err)
	}
	committed := false
	defer func() {
		if committed {
			return
		}
		log.Printf("INFO announcement_transaction_rollback_started announcement_id=%s", id)
		rollbackErr := tx.Rollback()
		switch {
		case errors.Is(rollbackErr, sql.ErrTxDone):
			log.Printf("INFO announcement_transaction_rollback_skipped announcement_id=%s reason=transaction_closed", id)
		case rollbackErr != nil:
			logAnnouncementPublishDBError(id, "transaction_rollback", rollbackErr)
		default:
			log.Printf("INFO announcement_transaction_rolled_back announcement_id=%s", id)
		}
	}()
	log.Printf("INFO announcement_transaction_started announcement_id=%s", id)

	var audience model.AnnouncementAudience
	var title, message string
	log.Printf("INFO announcement_publication_update_started announcement_id=%s", id)
	err = tx.QueryRowContext(ctx, `
		UPDATE announcements
		SET published_at = NOW()
		WHERE id = $1 AND published_at IS NULL AND deleted_at IS NULL
		RETURNING audience, title, message`, id).Scan(&audience, &title, &message)
	if err != nil {
		logAnnouncementPublishDBError(id, "publication_update", err)
		return fmt.Errorf("publish announcement: %w", err)
	}
	log.Printf("INFO announcement_publication_update_succeeded announcement_id=%s audience=%s", id, audience)

	log.Printf("INFO announcement_recipient_selection_started announcement_id=%s audience=%s", id, audience)
	var recipientCount int64
	err = tx.QueryRowContext(ctx,
		`WITH recipients AS (`+announcementRecipientSelect("$2")+`) SELECT COUNT(*) FROM recipients`,
		id, audience,
	).Scan(&recipientCount)
	if err != nil {
		logAnnouncementPublishDBError(id, "recipient_selection", err)
		return fmt.Errorf("select announcement recipients: %w", err)
	}
	log.Printf("INFO announcement_recipients_resolved announcement_id=%s recipient_count=%d", id, recipientCount)

	log.Printf("INFO announcement_notifications_insert_started announcement_id=%s", id)
	result, err := tx.ExecContext(ctx, `
		WITH recipients AS (`+announcementRecipientSelect("$4")+`)
		INSERT INTO notifications (recipient_id, type, title, message, announcement_id)
		SELECT recipient_id, 'ANNOUNCEMENT', $2, $3, $1
		FROM recipients
		ON CONFLICT (announcement_id, recipient_id)
		WHERE type = 'ANNOUNCEMENT'
		DO NOTHING`, id, title, message, audience)
	if err != nil {
		logAnnouncementPublishDBError(id, "notification_insert", err)
		return fmt.Errorf("deliver announcement notifications: %w", err)
	}
	insertedCount, err := result.RowsAffected()
	if err != nil {
		logAnnouncementPublishDBError(id, "notification_insert_count", err)
		return fmt.Errorf("count announcement notifications: %w", err)
	}
	log.Printf("INFO announcement_notifications_inserted announcement_id=%s inserted_count=%d", id, insertedCount)

	log.Printf("INFO announcement_transaction_commit_started announcement_id=%s", id)
	if err := tx.Commit(); err != nil {
		logAnnouncementPublishDBError(id, "transaction_commit", err)
		return fmt.Errorf("commit announcement publication: %w", err)
	}
	committed = true
	log.Printf("INFO announcement_transaction_committed announcement_id=%s", id)
	return nil
}

func logAnnouncementPublishDBError(id uuid.UUID, stage string, err error) {
	var pgErr *pq.Error
	if errors.As(err, &pgErr) {
		log.Printf(
			"ERROR announcement_publish_database_failed announcement_id=%s stage=%s sqlstate=%q constraint=%q table=%q column=%q pg_message=%q",
			id, stage, string(pgErr.Code), pgErr.Constraint, pgErr.Table, pgErr.Column, pgErr.Message,
		)
		return
	}
	log.Printf(
		"ERROR announcement_publish_database_failed announcement_id=%s stage=%s error=%q",
		id, stage, err,
	)
}

// SoftDelete hides an announcement without removing recipient notification history.
func (r *AnnouncementRepository) SoftDelete(ctx context.Context, id uuid.UUID) error {
	result, err := r.db.ExecContext(ctx, `
		UPDATE announcements
		SET deleted_at = COALESCE(deleted_at, NOW())
		WHERE id = $1 AND deleted_at IS NULL`, id)
	if err != nil {
		return fmt.Errorf("soft-delete announcement: %w", err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("count soft-deleted announcements: %w", err)
	}
	if rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func replaceAnnouncementTargets(ctx context.Context, tx *sql.Tx, announcementID uuid.UUID, classIDs []uuid.UUID) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM announcement_targets WHERE announcement_id = $1`, announcementID); err != nil {
		return fmt.Errorf("replace announcement targets: %w", err)
	}
	for _, classID := range classIDs {
		if classID == uuid.Nil {
			return fmt.Errorf("invalid announcement class target")
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO announcement_targets (announcement_id, class_id)
			VALUES ($1, $2)`, announcementID, classID); err != nil {
			return fmt.Errorf("insert announcement target: %w", err)
		}
	}
	return nil
}

func loadAnnouncementTargets(ctx context.Context, queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, announcements []model.Announcement, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	rows, err := queryer.QueryContext(ctx, `
		SELECT announcement_id, class_id
		FROM announcement_targets
		WHERE announcement_id = ANY($1)
		ORDER BY announcement_id, class_id`, pq.Array(ids))
	if err != nil {
		return fmt.Errorf("list announcement targets: %w", err)
	}
	defer rows.Close()
	indices := make(map[uuid.UUID]int, len(announcements))
	for i := range announcements {
		announcements[i].ClassIDs = []uuid.UUID{}
		indices[announcements[i].ID] = i
	}
	for rows.Next() {
		var announcementID, classID uuid.UUID
		if err := rows.Scan(&announcementID, &classID); err != nil {
			return fmt.Errorf("scan announcement target: %w", err)
		}
		if index, ok := indices[announcementID]; ok {
			announcements[index].ClassIDs = append(announcements[index].ClassIDs, classID)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate announcement targets: %w", err)
	}
	return nil
}
