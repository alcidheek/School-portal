-- Announcements are drafts until published_at is set.
-- deleted_at is a soft-delete marker; notification history is retained.

CREATE TABLE announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    title TEXT NOT NULL CHECK (length(btrim(title)) > 0),
    message TEXT NOT NULL CHECK (length(btrim(message)) > 0),
    audience TEXT NOT NULL
        CHECK (audience IN ('ALL', 'TEACHERS', 'STUDENTS', 'CLASSES')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ
);

-- One row per selected class. Used only when audience = 'CLASSES'.
CREATE TABLE announcement_targets (
    announcement_id UUID NOT NULL
        REFERENCES announcements(id) ON DELETE CASCADE,
    class_id UUID NOT NULL
        REFERENCES classes(id) ON DELETE RESTRICT,
    PRIMARY KEY (announcement_id, class_id)
);

-- Preserve the existing LESSON_REMINDER type while adding announcements.
ALTER TABLE notifications
    ADD COLUMN announcement_id UUID
        REFERENCES announcements(id) ON DELETE RESTRICT;

ALTER TABLE notifications
    DROP CONSTRAINT notification_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notification_type_check
        CHECK (type IN ('LESSON_REMINDER', 'ANNOUNCEMENT'));

-- Keep lesson reminder requirements and require announcement notifications
-- to reference an announcement rather than a timetable occurrence.
ALTER TABLE notifications
    ADD CONSTRAINT notification_announcement_fields_check
        CHECK (
            (
                type = 'ANNOUNCEMENT'
                AND announcement_id IS NOT NULL
                AND timetable_entry_id IS NULL
                AND lesson_date IS NULL
            )
            OR
            (
                type <> 'ANNOUNCEMENT'
                AND announcement_id IS NULL
            )
        );

CREATE UNIQUE INDEX notifications_announcement_recipient_unique
    ON notifications (announcement_id, recipient_id)
    WHERE type = 'ANNOUNCEMENT';

CREATE INDEX announcements_published_idx
    ON announcements (published_at DESC, id DESC)
    WHERE published_at IS NOT NULL
      AND deleted_at IS NULL;

CREATE INDEX announcement_targets_class_idx
    ON announcement_targets (class_id, announcement_id);
