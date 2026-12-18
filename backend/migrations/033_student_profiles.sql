-- Student-only personal details. Historical students may have no profile row.
-- Existing guardian names and phone numbers remain authoritative in users.
CREATE TABLE student_profiles (
    student_id UUID PRIMARY KEY
        REFERENCES users(id) ON DELETE CASCADE,
    date_of_birth DATE,
    gender TEXT
        CHECK (gender IN ('MALE', 'FEMALE', 'OTHER')),
    home_address TEXT,
    guardian_relationship TEXT
        CHECK (guardian_relationship IN ('FATHER', 'MOTHER', 'GUARDIAN', 'OTHER')),
    guardian_email TEXT
);
