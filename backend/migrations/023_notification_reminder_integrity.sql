-- Forward-only repair for deployments that used SET NULL in migration 022.
-- A lesson reminder cannot outlive its required source reference.
ALTER TABLE notifications DROP CONSTRAINT notifications_timetable_entry_id_fkey;
ALTER TABLE notifications ADD CONSTRAINT notifications_timetable_entry_id_fkey
    FOREIGN KEY (timetable_entry_id) REFERENCES timetable_entries(id) ON DELETE CASCADE;

-- Row locks taken during reminder insertion serialize this invalidation with
-- concurrent workers. Keep historical occurrences; remove misleading future ones.
CREATE FUNCTION invalidate_timetable_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(OLD.academic_session_id, OLD.term_id, OLD.class_id, OLD.subject_id,
           OLD.teacher_id, OLD.day_of_week, OLD.start_time, OLD.end_time)
       IS DISTINCT FROM
       ROW(NEW.academic_session_id, NEW.term_id, NEW.class_id, NEW.subject_id,
           NEW.teacher_id, NEW.day_of_week, NEW.start_time, NEW.end_time) THEN
        DELETE FROM notifications
        WHERE timetable_entry_id=OLD.id AND type='LESSON_REMINDER'
          AND (lesson_date + OLD.start_time) AT TIME ZONE 'Africa/Lagos' > clock_timestamp();
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER invalidate_timetable_reminders AFTER UPDATE ON timetable_entries
    FOR EACH ROW EXECUTE FUNCTION invalidate_timetable_reminders();

-- Recheck after the repository has acquired all source locks. A statement that
-- waited for locks must not insert a reminder after the lesson has begun.
CREATE FUNCTION guard_lesson_reminder() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE starts_at TIMESTAMPTZ;
BEGIN
    SELECT (NEW.lesson_date + start_time) AT TIME ZONE 'Africa/Lagos'
      INTO starts_at FROM timetable_entries WHERE id=NEW.timetable_entry_id;
    IF starts_at IS NULL OR starts_at <= clock_timestamp() THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_lesson_reminder BEFORE INSERT ON notifications
    FOR EACH ROW WHEN (NEW.type='LESSON_REMINDER') EXECUTE FUNCTION guard_lesson_reminder();

CREATE FUNCTION invalidate_inactive_period_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.is_active AND NOT NEW.is_active THEN
        DELETE FROM notifications n USING timetable_entries e
        WHERE n.timetable_entry_id=e.id AND n.type='LESSON_REMINDER'
          AND (n.lesson_date + e.start_time) AT TIME ZONE 'Africa/Lagos' > clock_timestamp()
          AND ((TG_TABLE_NAME='terms' AND e.term_id=NEW.id)
            OR (TG_TABLE_NAME='academic_sessions' AND e.academic_session_id=NEW.id));
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER invalidate_inactive_term_reminders AFTER UPDATE OF is_active ON terms
    FOR EACH ROW EXECUTE FUNCTION invalidate_inactive_period_reminders();
CREATE TRIGGER invalidate_inactive_session_reminders AFTER UPDATE OF is_active ON academic_sessions
    FOR EACH ROW EXECUTE FUNCTION invalidate_inactive_period_reminders();
