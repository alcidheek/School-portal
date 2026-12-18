CREATE TABLE class_result_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    academic_session_id UUID NOT NULL,
    term_id UUID NOT NULL,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status TEXT NOT NULL CHECK (
        status IN ('compiled', 'class_teacher_signed', 'returned',
                   'admin_approved', 'superseded')
    ),
    compiled_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    compiled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    class_teacher_signed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    class_teacher_signed_at TIMESTAMPTZ,
    admin_approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    admin_approved_at TIMESTAMPTZ,
    UNIQUE (class_id, academic_session_id, term_id, version_number),
    FOREIGN KEY (academic_session_id, term_id)
        REFERENCES terms(academic_session_id, id) ON DELETE RESTRICT,
    CHECK (
        (class_teacher_signed_by IS NULL) = (class_teacher_signed_at IS NULL)
    ),
    CHECK (
        (admin_approved_by IS NULL) = (admin_approved_at IS NULL)
    )
);

CREATE TABLE class_result_students (
    version_id UUID NOT NULL REFERENCES class_result_versions(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    total_score NUMERIC(8, 2) NOT NULL CHECK (total_score >= 0),
    average_score NUMERIC(5, 2) NOT NULL CHECK (average_score BETWEEN 0 AND 100),
    required_subject_ids UUID[] NOT NULL,
    class_position INTEGER NOT NULL CHECK (class_position > 0),
    rank_cohort_size INTEGER NOT NULL CHECK (rank_cohort_size > 0),
    class_teacher_remark TEXT NOT NULL DEFAULT '',
    administrator_remark TEXT NOT NULL DEFAULT '',
    attendance_present INTEGER,
    attendance_expected INTEGER,
    PRIMARY KEY (version_id, student_id),
    CHECK (
        attendance_present IS NULL OR
        (attendance_expected IS NOT NULL AND
         attendance_present BETWEEN 0 AND attendance_expected)
    )
);

CREATE TABLE class_result_subjects (
    version_id UUID NOT NULL,
    student_id UUID NOT NULL,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
    subject_name TEXT NOT NULL,
    ca_score NUMERIC(5, 2) NOT NULL CHECK (ca_score BETWEEN 0 AND 40),
    exam_score NUMERIC(5, 2) NOT NULL CHECK (exam_score BETWEEN 0 AND 60),
    total_score NUMERIC(5, 2) NOT NULL CHECK (
        total_score BETWEEN 0 AND 100 AND total_score = ca_score + exam_score
    ),
    grade CHAR(1) NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D', 'E', 'F')),
    PRIMARY KEY (version_id, student_id, subject_id),
    FOREIGN KEY (version_id, student_id)
        REFERENCES class_result_students(version_id, student_id) ON DELETE RESTRICT
);

CREATE TABLE class_result_version_events (
    id BIGSERIAL PRIMARY KEY,
    version_id UUID NOT NULL REFERENCES class_result_versions(id) ON DELETE RESTRICT,
    action TEXT NOT NULL CHECK (
        action IN ('compiled', 'remarks_updated', 'class_teacher_signed',
                   'returned', 'admin_approved', 'superseded', 'published')
    ),
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reason TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE class_term_publications
    ADD COLUMN result_version_id UUID
        REFERENCES class_result_versions(id) ON DELETE RESTRICT;
