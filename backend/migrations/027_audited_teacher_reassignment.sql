-- Forward-only migration. The migration runner supplies the transaction.
--
-- Teacher reassignment is deliberately separate from subject-offering and
-- enrollment corrections. The database checks below complement the Go
-- service's authenticated Administrator authorization; they do not establish
-- the identity of the caller using the application's database credentials.

ALTER TABLE term_configuration_events
    ADD COLUMN reason TEXT;

CREATE TABLE teacher_assignment_correction_windows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id BIGINT NOT NULL DEFAULT txid_current(),
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    academic_session_id UUID NOT NULL
        REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    term_id UUID NOT NULL,
    category TEXT NOT NULL
        CHECK (category IN ('class_teachers', 'subject_teachers')),
    subject_id UUID REFERENCES subjects(id) ON DELETE RESTRICT,
    opened_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    closed_at TIMESTAMPTZ,

    FOREIGN KEY (academic_session_id, term_id)
        REFERENCES terms(academic_session_id, id) ON DELETE RESTRICT,

    CHECK (
        (category = 'class_teachers' AND subject_id IS NULL)
        OR
        (category = 'subject_teachers' AND subject_id IS NOT NULL)
    )
);

ALTER TABLE term_configuration_events
    ADD COLUMN correction_window_id UUID UNIQUE
        REFERENCES teacher_assignment_correction_windows(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX teacher_assignment_class_window_once_per_tx
    ON teacher_assignment_correction_windows
       (transaction_id, class_id, academic_session_id, term_id)
    WHERE category = 'class_teachers';

CREATE UNIQUE INDEX teacher_assignment_subject_window_once_per_tx
    ON teacher_assignment_correction_windows
       (transaction_id, class_id, academic_session_id, term_id, subject_id)
    WHERE category = 'subject_teachers';

CREATE INDEX teacher_assignment_correction_window_scope_idx
    ON teacher_assignment_correction_windows
       (transaction_id, class_id, academic_session_id, term_id, category);

COMMENT ON TABLE teacher_assignment_correction_windows IS
    'Transaction-scoped authorization context for post-submission teacher reassignment only. Database safeguards complement authenticated Go service authorization and do not authenticate the caller.';

CREATE OR REPLACE FUNCTION teacher_assignment_correction_window_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    latest_status TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(6006001);

    IF TG_OP = 'UPDATE' THEN
        IF OLD.transaction_id <> txid_current()
           OR OLD.closed_at IS NOT NULL
           OR NEW.closed_at IS NULL
           OR (to_jsonb(NEW) - 'closed_at')
              IS DISTINCT FROM
              (to_jsonb(OLD) - 'closed_at') THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'a correction window may only be closed once in its opening transaction';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher-assignment correction window history cannot be deleted';
    END IF;

    IF NEW.transaction_id <> txid_current() THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher-assignment correction window must belong to the current transaction';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM users u
        WHERE u.id = NEW.opened_by
          AND u.is_active
          AND u.role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'an active Administrator must open the correction window';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM terms t
        JOIN academic_sessions s ON s.id = t.academic_session_id
        WHERE t.id = NEW.term_id
          AND t.academic_session_id = NEW.academic_session_id
          AND t.is_active
          AND s.is_active
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher reassignment is allowed only in the active academic period';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM result_batch_events b
        WHERE b.class_id = NEW.class_id
          AND b.academic_session_id = NEW.academic_session_id
          AND b.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'correction windows are only for class-terms with result submissions';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM class_term_publications p
        WHERE p.class_id = NEW.class_id
          AND p.academic_session_id = NEW.academic_session_id
          AND p.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'published class results cannot be changed';
    END IF;

    SELECT v.status
      INTO latest_status
    FROM class_result_versions v
    WHERE v.class_id = NEW.class_id
      AND v.academic_session_id = NEW.academic_session_id
      AND v.term_id = NEW.term_id
    ORDER BY v.version_number DESC
    LIMIT 1;

    IF latest_status IN ('class_teacher_signed', 'admin_approved') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'return the signed class result before teacher reassignment';
    END IF;

    IF NEW.category = 'class_teachers' AND NOT EXISTS (
        SELECT 1
        FROM class_teacher_assignments a
        WHERE a.class_id = NEW.class_id
          AND a.academic_session_id = NEW.academic_session_id
          AND a.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'there is no existing Class Teacher assignment to replace';
    END IF;

    IF NEW.category = 'subject_teachers' AND NOT EXISTS (
        SELECT 1
        FROM teacher_subject_assignments a
        WHERE a.class_id = NEW.class_id
          AND a.academic_session_id = NEW.academic_session_id
          AND a.term_id = NEW.term_id
          AND a.subject_id = NEW.subject_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'there is no existing Subject Teacher assignment to replace';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER teacher_assignment_correction_window_guard
    BEFORE INSERT OR UPDATE OR DELETE
    ON teacher_assignment_correction_windows
    FOR EACH ROW
    EXECUTE FUNCTION teacher_assignment_correction_window_guard();

CREATE OR REPLACE FUNCTION teacher_assignment_correction_window_must_close()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM teacher_assignment_correction_windows w
        WHERE w.id = NEW.id
          AND w.closed_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher-assignment correction window must close before commit';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM term_configuration_events e
        WHERE e.correction_window_id = NEW.id
          AND e.academic_session_id = NEW.academic_session_id
          AND e.term_id = NEW.term_id
          AND e.actor_id = NEW.opened_by
          AND e.action = NEW.category || '.replace'
          AND e.reason = NEW.reason
          AND e.old_record IS NOT NULL
          AND e.new_record IS NOT NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher reassignment must have a matching reasoned audit event';
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER teacher_assignment_correction_window_close_check
    AFTER INSERT
    ON teacher_assignment_correction_windows
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION teacher_assignment_correction_window_must_close();

CREATE OR REPLACE FUNCTION result_configuration_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    has_submission BOOLEAN := FALSE;
    has_window BOOLEAN := FALSE;
    latest_status TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(6006001);

    IF TG_OP = 'UPDATE'
       AND (NEW.academic_session_id, NEW.term_id)
           IS DISTINCT FROM
           (OLD.academic_session_id, OLD.term_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'historical term relationship cannot be moved; initialize the target term';
    END IF;

    IF TG_OP = 'UPDATE'
       AND TG_TABLE_NAME IN
           ('class_teacher_assignments', 'teacher_subject_assignments') THEN

        IF (to_jsonb(NEW) - 'teacher_id' - 'updated_at')
           IS DISTINCT FROM
           (to_jsonb(OLD) - 'teacher_id' - 'updated_at') THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'teacher reassignment cannot change assignment identity or history';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM terms t
            JOIN academic_sessions s ON s.id = t.academic_session_id
            WHERE t.id = NEW.term_id
              AND t.academic_session_id = NEW.academic_session_id
              AND t.is_active
              AND s.is_active
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'teacher reassignment is allowed only in the active academic period';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM users u
            WHERE u.id = NEW.teacher_id
              AND u.is_active
              AND u.role = 'TEACHER'
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'replacement must be an active Teacher';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM class_term_publications p
            WHERE p.class_id = NEW.class_id
              AND p.academic_session_id = NEW.academic_session_id
              AND p.term_id = NEW.term_id
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'published class results cannot be changed';
        END IF;

        SELECT v.status
          INTO latest_status
        FROM class_result_versions v
        WHERE v.class_id = NEW.class_id
          AND v.academic_session_id = NEW.academic_session_id
          AND v.term_id = NEW.term_id
        ORDER BY v.version_number DESC
        LIMIT 1;

        IF latest_status IN ('class_teacher_signed', 'admin_approved') THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'return the signed class result before teacher reassignment';
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM result_batch_events b
            WHERE b.class_id = OLD.class_id
              AND b.academic_session_id = OLD.academic_session_id
              AND b.term_id = OLD.term_id
        ) INTO has_submission;

        IF has_submission THEN
            IF TG_TABLE_NAME = 'class_teacher_assignments' THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM teacher_assignment_correction_windows w
                    WHERE w.transaction_id = txid_current()
                      AND w.closed_at IS NULL
                      AND w.class_id = OLD.class_id
                      AND w.academic_session_id = OLD.academic_session_id
                      AND w.term_id = OLD.term_id
                      AND w.category = 'class_teachers'
                      AND w.subject_id IS NULL
                ) INTO has_window;
            ELSE
                SELECT EXISTS (
                    SELECT 1
                    FROM teacher_assignment_correction_windows w
                    WHERE w.transaction_id = txid_current()
                      AND w.closed_at IS NULL
                      AND w.class_id = OLD.class_id
                      AND w.academic_session_id = OLD.academic_session_id
                      AND w.term_id = OLD.term_id
                      AND w.category = 'subject_teachers'
                      AND w.subject_id = OLD.subject_id
                ) INTO has_window;
            END IF;

            IF NOT has_window THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'class-term configuration is locked after first submission';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP <> 'INSERT' AND EXISTS (
        SELECT 1
        FROM result_batch_events b
        WHERE b.class_id = OLD.class_id
          AND b.academic_session_id = OLD.academic_session_id
          AND b.term_id = OLD.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'class-term configuration is locked after first submission';
    END IF;

    IF TG_OP <> 'DELETE' AND EXISTS (
        SELECT 1
        FROM result_batch_events b
        WHERE b.class_id = NEW.class_id
          AND b.academic_session_id = NEW.academic_session_id
          AND b.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'class-term configuration is locked after first submission';
    END IF;

    IF TG_TABLE_NAME = 'class_subject_offerings'
       AND TG_OP <> 'INSERT'
       AND EXISTS (
           SELECT 1
           FROM results r
           WHERE r.class_id = OLD.class_id
             AND r.academic_session_id = OLD.academic_session_id
             AND r.term_id = OLD.term_id
             AND r.subject_id = OLD.subject_id
       ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'term offering has recorded results';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;
