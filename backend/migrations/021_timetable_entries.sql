-- Forward only. The migration runner supplies the transaction.
-- btree_gist supplies GiST equality operators for UUIDs and small integers.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- A composite reference preserves the exact teacher assignment, including its
-- session and term, even when assignments are concurrently changed or removed.
ALTER TABLE teacher_subject_assignments
    ADD CONSTRAINT timetable_assignment_context_unique
    UNIQUE (teacher_id, class_id, subject_id, academic_session_id, term_id);

CREATE TABLE timetable_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    academic_session_id UUID NOT NULL,
    term_id UUID NOT NULL,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
    teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    day_of_week SMALLINT NOT NULL,
    start_time TIME(0) WITHOUT TIME ZONE NOT NULL,
    end_time TIME(0) WITHOUT TIME ZONE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT timetable_weekday_check CHECK (day_of_week BETWEEN 1 AND 5),
    CONSTRAINT timetable_time_check CHECK (start_time < end_time),
    CONSTRAINT timetable_term_context_fk
        FOREIGN KEY (academic_session_id, term_id)
        REFERENCES terms(academic_session_id, id) ON DELETE RESTRICT,
    CONSTRAINT timetable_offering_fk
        FOREIGN KEY (class_id, academic_session_id, term_id, subject_id)
        REFERENCES class_subject_offerings(class_id, academic_session_id, term_id, subject_id)
        ON DELETE RESTRICT,
    CONSTRAINT timetable_assignment_fk
        FOREIGN KEY (teacher_id, class_id, subject_id, academic_session_id, term_id)
        REFERENCES teacher_subject_assignments(teacher_id, class_id, subject_id, academic_session_id, term_id)
        ON DELETE RESTRICT,

    -- PostgreSQL has no built-in time range. Anchor wall-clock times to a fixed
    -- date to obtain immutable timestamp ranges without timezone conversion.
    -- Half-open ranges allow adjacent lessons; exclusions also cover updates
    -- and concurrent writers, without an entry conflicting with itself.
    CONSTRAINT timetable_class_overlap EXCLUDE USING gist (
        term_id WITH =,
        class_id WITH =,
        day_of_week WITH =,
        tsrange(DATE '2000-01-01' + start_time,
                DATE '2000-01-01' + end_time, '[)') WITH &&
    ),
    CONSTRAINT timetable_teacher_overlap EXCLUDE USING gist (
        term_id WITH =,
        teacher_id WITH =,
        day_of_week WITH =,
        tsrange(DATE '2000-01-01' + start_time,
                DATE '2000-01-01' + end_time, '[)') WITH &&
    )
);

CREATE INDEX timetable_session_term_schedule_idx
    ON timetable_entries(academic_session_id, term_id, day_of_week, start_time, id);
CREATE INDEX timetable_class_schedule_idx
    ON timetable_entries(class_id, term_id, day_of_week, start_time, id);
CREATE INDEX timetable_teacher_schedule_idx
    ON timetable_entries(teacher_id, term_id, day_of_week, start_time, id);
-- Supports the future worker's term/weekday/start-time window query.
CREATE INDEX timetable_upcoming_idx
    ON timetable_entries(term_id, day_of_week, start_time, id);

CREATE FUNCTION timetable_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Lock the account against concurrent role/deactivation changes until this
    -- write commits. Existing entries remain historical records if an account
    -- is later deactivated; new writes must select an active teacher.
    PERFORM 1 FROM users
        WHERE id = NEW.teacher_id AND role = 'TEACHER' AND is_active
        FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P6021',
            MESSAGE = 'timetable requires an active teacher account';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        NEW.created_at := OLD.created_at;
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER timetable_entry_guard
    BEFORE INSERT OR UPDATE ON timetable_entries
    FOR EACH ROW EXECUTE FUNCTION timetable_entry_guard();
