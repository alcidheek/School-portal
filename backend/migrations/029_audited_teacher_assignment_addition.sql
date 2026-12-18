-- Forward-only migration. The migration runner supplies the transaction.
--
-- A submitted batch locks enrollment and subject-offering configuration. It
-- must not prevent an Administrator from assigning a teacher to an existing,
-- still-unassigned class/subject slot. The correction window remains
-- transaction-scoped and this database guard complements authenticated Go
-- service authorization; it does not authenticate the caller's identity.

ALTER TABLE teacher_assignment_correction_windows
    ADD COLUMN operation TEXT NOT NULL DEFAULT 'replace'
        CHECK (operation IN ('assign', 'replace'));

ALTER TABLE teacher_assignment_correction_windows
    ALTER COLUMN reason DROP NOT NULL;

ALTER TABLE teacher_assignment_correction_windows
    DROP CONSTRAINT teacher_assignment_correction_windows_reason_check;

ALTER TABLE teacher_assignment_correction_windows
    ADD CONSTRAINT teacher_assignment_correction_windows_reason_check
        CHECK (
            (
                operation = 'replace'
                AND reason IS NOT NULL
                AND length(btrim(reason)) > 0
            )
            OR
            (
                operation = 'assign'
                AND (reason IS NULL OR length(btrim(reason)) > 0)
            )
        );

COMMENT ON COLUMN teacher_assignment_correction_windows.operation IS
    'Audited assignment operation: replace an existing teacher or assign a teacher to an existing unassigned slot.';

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

    IF NEW.transaction_id <> txid_current() OR NEW.closed_at IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher-assignment correction window must belong to the current transaction and start open';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM users u
        WHERE u.id = NEW.opened_by AND u.is_active AND u.role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'an active Administrator must open the correction window';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM terms t JOIN academic_sessions s ON s.id = t.academic_session_id
        WHERE t.id = NEW.term_id
          AND t.academic_session_id = NEW.academic_session_id
          AND t.is_active AND s.is_active
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher assignment correction is allowed only in the active academic period';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM result_batch_events b
        WHERE b.class_id = NEW.class_id
          AND b.academic_session_id = NEW.academic_session_id
          AND b.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'correction windows are only for class-terms with result submissions';
    END IF;

    IF EXISTS (
        SELECT 1 FROM class_term_publications p
        WHERE p.class_id = NEW.class_id
          AND p.academic_session_id = NEW.academic_session_id
          AND p.term_id = NEW.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'published class results cannot be changed';
    END IF;

    SELECT v.status INTO latest_status
    FROM class_result_versions v
    WHERE v.class_id = NEW.class_id
      AND v.academic_session_id = NEW.academic_session_id
      AND v.term_id = NEW.term_id
    ORDER BY v.version_number DESC
    LIMIT 1;

    IF latest_status IN ('class_teacher_signed', 'admin_approved') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'return the signed class result before teacher assignment correction';
    END IF;

    IF NEW.operation = 'replace' THEN
        IF NEW.category = 'class_teachers' AND NOT EXISTS (
            SELECT 1 FROM class_teacher_assignments a
            WHERE a.class_id = NEW.class_id
              AND a.academic_session_id = NEW.academic_session_id
              AND a.term_id = NEW.term_id
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'there is no existing Class Teacher assignment to replace';
        END IF;

        IF NEW.category = 'subject_teachers' AND NOT EXISTS (
            SELECT 1 FROM teacher_subject_assignments a
            WHERE a.class_id = NEW.class_id
              AND a.academic_session_id = NEW.academic_session_id
              AND a.term_id = NEW.term_id
              AND a.subject_id = NEW.subject_id
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'there is no existing Subject Teacher assignment to replace';
        END IF;
    ELSE
        IF NEW.category = 'class_teachers' AND EXISTS (
            SELECT 1 FROM class_teacher_assignments a
            WHERE a.class_id = NEW.class_id
              AND a.academic_session_id = NEW.academic_session_id
              AND a.term_id = NEW.term_id
        ) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'P6001',
                MESSAGE = 'a Class Teacher is already assigned for this class-term';
        END IF;

        IF NEW.category = 'subject_teachers' THEN
            IF NOT EXISTS (
                SELECT 1 FROM class_subject_offerings o
                WHERE o.class_id = NEW.class_id
                  AND o.academic_session_id = NEW.academic_session_id
                  AND o.term_id = NEW.term_id
                  AND o.subject_id = NEW.subject_id
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'teacher can only be assigned to an existing subject offering';
            END IF;

            IF EXISTS (
                SELECT 1 FROM teacher_subject_assignments a
                WHERE a.class_id = NEW.class_id
                  AND a.academic_session_id = NEW.academic_session_id
                  AND a.term_id = NEW.term_id
                  AND a.subject_id = NEW.subject_id
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'a Subject Teacher is already assigned for this class-subject-term';
            END IF;

            IF EXISTS (
                SELECT 1 FROM result_batch_events b
                WHERE b.class_id = NEW.class_id
                  AND b.academic_session_id = NEW.academic_session_id
                  AND b.term_id = NEW.term_id
                  AND b.subject_id = NEW.subject_id
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'a submitted subject batch cannot be reassigned through the assignment-addition operation';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION teacher_assignment_correction_window_must_close()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM teacher_assignment_correction_windows w
        WHERE w.id = NEW.id AND w.closed_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher-assignment correction window must close before commit';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM term_configuration_events e
        WHERE e.correction_window_id = NEW.id
          AND e.academic_session_id = NEW.academic_session_id
          AND e.term_id = NEW.term_id
          AND e.actor_id = NEW.opened_by
          AND e.action = NEW.category || '.' || NEW.operation
          AND e.reason IS NOT DISTINCT FROM NEW.reason
          AND e.old_record IS NOT NULL
          AND e.new_record IS NOT NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'teacher assignment correction must have a matching audit event';
    END IF;

    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION result_configuration_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    has_submission BOOLEAN := FALSE;
    has_window BOOLEAN := FALSE;
    latest_status TEXT;
    assignment_category TEXT;
    assignment_subject UUID;
    assignment_class UUID;
    assignment_session UUID;
    assignment_term UUID;
BEGIN
    PERFORM pg_advisory_xact_lock(6006001);

    IF TG_OP = 'UPDATE'
       AND (NEW.academic_session_id, NEW.term_id)
           IS DISTINCT FROM (OLD.academic_session_id, OLD.term_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'historical term relationship cannot be moved; initialize the target term';
    END IF;

    IF TG_TABLE_NAME IN ('class_teacher_assignments', 'teacher_subject_assignments')
       AND TG_OP IN ('INSERT', 'UPDATE') THEN
        assignment_category := CASE TG_TABLE_NAME
            WHEN 'class_teacher_assignments' THEN 'class_teachers'
            ELSE 'subject_teachers'
        END;
        assignment_subject := CASE WHEN TG_TABLE_NAME = 'teacher_subject_assignments'
            THEN NEW.subject_id ELSE NULL END;
        assignment_class := NEW.class_id;
        assignment_session := NEW.academic_session_id;
        assignment_term := NEW.term_id;

        IF TG_OP = 'UPDATE' THEN
            IF (to_jsonb(NEW) - 'teacher_id' - 'updated_at')
               IS DISTINCT FROM
               (to_jsonb(OLD) - 'teacher_id' - 'updated_at') THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'teacher reassignment cannot change assignment identity or history';
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM terms t
                JOIN academic_sessions s ON s.id = t.academic_session_id
                WHERE t.id = NEW.term_id
                  AND t.academic_session_id = NEW.academic_session_id
                  AND t.is_active AND s.is_active
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'teacher reassignment is allowed only in the active academic period';
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM users u
                WHERE u.id = NEW.teacher_id AND u.is_active AND u.role = 'TEACHER'
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'replacement must be an active Teacher';
            END IF;

            IF EXISTS (
                SELECT 1 FROM class_term_publications p
                WHERE p.class_id = OLD.class_id
                  AND p.academic_session_id = OLD.academic_session_id
                  AND p.term_id = OLD.term_id
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'published class results cannot be changed';
            END IF;

            SELECT v.status INTO latest_status
            FROM class_result_versions v
            WHERE v.class_id = OLD.class_id
              AND v.academic_session_id = OLD.academic_session_id
              AND v.term_id = OLD.term_id
            ORDER BY v.version_number DESC LIMIT 1;

            IF latest_status IN ('class_teacher_signed', 'admin_approved') THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'return the signed class result before teacher reassignment';
            END IF;

            SELECT EXISTS (
                SELECT 1 FROM result_batch_events b
                WHERE b.class_id = OLD.class_id
                  AND b.academic_session_id = OLD.academic_session_id
                  AND b.term_id = OLD.term_id
            ) INTO has_submission;

            IF has_submission THEN
                IF assignment_category = 'class_teachers' THEN
                    SELECT EXISTS (
                        SELECT 1 FROM teacher_assignment_correction_windows w
                        WHERE w.transaction_id = txid_current()
                          AND w.closed_at IS NULL
                          AND w.operation = 'replace'
                          AND w.class_id = OLD.class_id
                          AND w.academic_session_id = OLD.academic_session_id
                          AND w.term_id = OLD.term_id
                          AND w.category = assignment_category
                          AND w.subject_id IS NULL
                    ) INTO has_window;
                ELSE
                    SELECT EXISTS (
                        SELECT 1 FROM teacher_assignment_correction_windows w
                        WHERE w.transaction_id = txid_current()
                          AND w.closed_at IS NULL
                          AND w.operation = 'replace'
                          AND w.class_id = OLD.class_id
                          AND w.academic_session_id = OLD.academic_session_id
                          AND w.term_id = OLD.term_id
                          AND w.category = assignment_category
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

        -- Before the first submission, retain the existing ordinary assignment
        -- behavior. After submission, additions are limited to audited windows.
        SELECT EXISTS (
            SELECT 1 FROM result_batch_events b
            WHERE b.class_id = NEW.class_id
              AND b.academic_session_id = NEW.academic_session_id
              AND b.term_id = NEW.term_id
        ) INTO has_submission;

        IF has_submission THEN
            IF NOT EXISTS (
                SELECT 1 FROM terms t
                JOIN academic_sessions s ON s.id = t.academic_session_id
                WHERE t.id = NEW.term_id
                  AND t.academic_session_id = NEW.academic_session_id
                  AND t.is_active AND s.is_active
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'teacher assignment is allowed only in the active academic period';
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM users u
                WHERE u.id = NEW.teacher_id AND u.is_active AND u.role = 'TEACHER'
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'assignment must target an active Teacher';
            END IF;

            IF EXISTS (
                SELECT 1 FROM class_term_publications p
                WHERE p.class_id = NEW.class_id
                  AND p.academic_session_id = NEW.academic_session_id
                  AND p.term_id = NEW.term_id
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'published class results cannot be changed';
            END IF;

            SELECT v.status INTO latest_status
            FROM class_result_versions v
            WHERE v.class_id = NEW.class_id
              AND v.academic_session_id = NEW.academic_session_id
              AND v.term_id = NEW.term_id
            ORDER BY v.version_number DESC LIMIT 1;

            IF latest_status IN ('class_teacher_signed', 'admin_approved') THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'return the signed class result before teacher assignment addition';
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM teacher_assignment_correction_windows w
                WHERE w.transaction_id = txid_current()
                  AND w.closed_at IS NULL
                  AND w.operation = 'assign'
                  AND w.class_id = NEW.class_id
                  AND w.academic_session_id = NEW.academic_session_id
                  AND w.term_id = NEW.term_id
                  AND w.category = assignment_category
                  AND w.subject_id IS NOT DISTINCT FROM assignment_subject
            ) THEN
                RAISE EXCEPTION USING
                    ERRCODE = 'P6001',
                    MESSAGE = 'post-submission teacher assignment requires an audited assignment window';
            END IF;

            IF assignment_category = 'class_teachers' THEN
                IF EXISTS (
                    SELECT 1 FROM class_teacher_assignments a
                    WHERE a.class_id = NEW.class_id
                      AND a.academic_session_id = NEW.academic_session_id
                      AND a.term_id = NEW.term_id
                ) THEN
                    RAISE EXCEPTION USING
                        ERRCODE = 'P6001',
                        MESSAGE = 'a Class Teacher is already assigned for this class-term';
                END IF;
            ELSE
                IF NOT EXISTS (
                    SELECT 1 FROM class_subject_offerings o
                    WHERE o.class_id = NEW.class_id
                      AND o.academic_session_id = NEW.academic_session_id
                      AND o.term_id = NEW.term_id
                      AND o.subject_id = NEW.subject_id
                ) THEN
                    RAISE EXCEPTION USING
                        ERRCODE = 'P6001',
                        MESSAGE = 'teacher can only be assigned to an existing subject offering';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM teacher_subject_assignments a
                    WHERE a.class_id = NEW.class_id
                      AND a.academic_session_id = NEW.academic_session_id
                      AND a.term_id = NEW.term_id
                      AND a.subject_id = NEW.subject_id
                ) THEN
                    RAISE EXCEPTION USING
                        ERRCODE = 'P6001',
                        MESSAGE = 'a Subject Teacher is already assigned for this class-subject-term';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM result_batch_events b
                    WHERE b.class_id = NEW.class_id
                      AND b.academic_session_id = NEW.academic_session_id
                      AND b.term_id = NEW.term_id
                      AND b.subject_id = NEW.subject_id
                ) THEN
                    RAISE EXCEPTION USING
                        ERRCODE = 'P6001',
                        MESSAGE = 'a submitted subject batch cannot be assigned through the assignment-addition operation';
                END IF;
            END IF;

            RETURN NEW;
        END IF;
    END IF;

    -- Preserve Migration 016 protections for enrollment/offering changes and
    -- all non-assignment writes. This exception is only for the assignment
    -- INSERT path above; it never creates or retires subject offerings.
    IF TG_OP <> 'INSERT' AND EXISTS (
        SELECT 1 FROM result_batch_events b
        WHERE b.class_id = OLD.class_id
          AND b.academic_session_id = OLD.academic_session_id
          AND b.term_id = OLD.term_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P6001',
            MESSAGE = 'class-term configuration is locked after first submission';
    END IF;

    IF TG_OP <> 'DELETE' AND EXISTS (
        SELECT 1 FROM result_batch_events b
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
           SELECT 1 FROM results r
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
