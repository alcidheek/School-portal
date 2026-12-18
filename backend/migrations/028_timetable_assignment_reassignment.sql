-- Keep term timetable entries aligned with an audited subject-teacher
-- reassignment. Existing overlap and active-teacher guards still apply.
ALTER TABLE timetable_entries
    DROP CONSTRAINT timetable_assignment_fk;

ALTER TABLE timetable_entries
    ADD CONSTRAINT timetable_assignment_fk
    FOREIGN KEY (teacher_id, class_id, subject_id, academic_session_id, term_id)
    REFERENCES teacher_subject_assignments
        (teacher_id, class_id, subject_id, academic_session_id, term_id)
    ON UPDATE CASCADE
    ON DELETE RESTRICT;
