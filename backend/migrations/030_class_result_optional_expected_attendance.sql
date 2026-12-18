-- Compilation snapshots recorded attendance before an expected school-day
-- count is available. Keep that count unknown rather than inventing a total.
ALTER TABLE class_result_students
    DROP CONSTRAINT class_result_students_check,
    ADD CONSTRAINT class_result_students_attendance_bounds_check CHECK (
        (attendance_present IS NULL OR attendance_present >= 0)
        AND (attendance_expected IS NULL OR attendance_expected >= 0)
        AND (attendance_present IS NULL OR attendance_expected IS NULL
             OR attendance_present <= attendance_expected)
    );
