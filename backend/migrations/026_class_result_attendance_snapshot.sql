ALTER TABLE class_result_students
    ADD COLUMN attendance_recorded_count INTEGER;

ALTER TABLE class_result_students
    ADD CONSTRAINT class_result_students_attendance_recorded_count_check
    CHECK (
        attendance_recorded_count IS NULL OR
        (
            attendance_recorded_count >= 0
            AND attendance_present IS NOT NULL
            AND attendance_present <= attendance_recorded_count
        )
    );
