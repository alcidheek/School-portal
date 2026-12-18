
-- Migration 022: In-app notifications
-- Stores notifications for teachers and other users.
-- Designed to support recurring timetable reminders.
-- Forward-only migration.

CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- User receiving the notification.
    recipient_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    -- Notification category.
    type TEXT NOT NULL,

    -- Notification content.
    title TEXT NOT NULL,
    message TEXT NOT NULL,

    -- Optional timetable lesson reference.
timetable_entry_id UUID
    REFERENCES timetable_entries(id) ON DELETE CASCADE,
    -- School-local calendar date of the lesson occurrence.
    lesson_date DATE,

    -- Notification timestamps.
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ,

    -- Ensure notification content is not empty.
    CONSTRAINT notification_title_check
        CHECK (length(btrim(title)) > 0),

    CONSTRAINT notification_message_check
        CHECK (length(btrim(message)) > 0),

    -- Supported notification types for the MVP.
    CONSTRAINT notification_type_check
        CHECK (type IN ('LESSON_REMINDER')),

    -- Lesson reminders require an occurrence date and timetable reference.
    CONSTRAINT notification_lesson_fields_check
        CHECK (
            type <> 'LESSON_REMINDER'
            OR (
                timetable_entry_id IS NOT NULL
                AND lesson_date IS NOT NULL
            )
        ),

    -- A notification cannot be marked read before creation.
    CONSTRAINT notification_read_time_check
        CHECK (
            read_at IS NULL
            OR read_at >= created_at
        )
);

-- Prevent duplicate reminders for the same teacher,
-- timetable entry, and school-local lesson date.
CREATE UNIQUE INDEX notifications_lesson_reminder_unique
    ON notifications (
        recipient_id,
        timetable_entry_id,
        lesson_date,
        type
    )
    WHERE type = 'LESSON_REMINDER';

-- Efficiently list a user's latest notifications.
CREATE INDEX notifications_recipient_created_idx
    ON notifications (
        recipient_id,
        created_at DESC,
        id DESC
    );

-- Efficiently retrieve unread notifications.
CREATE INDEX notifications_unread_idx
    ON notifications (
        recipient_id,
        created_at DESC
    )
    WHERE read_at IS NULL;

-- Efficiently find notifications associated with
-- timetable entries.
CREATE INDEX notifications_timetable_entry_idx
    ON notifications(timetable_entry_id)
    WHERE timetable_entry_id IS NOT NULL;
