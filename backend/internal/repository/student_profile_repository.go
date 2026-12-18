package repository

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

// GetStudentProfile returns empty fields for a legacy student without a profile.
// Authorization belongs to the service; non-student IDs return sql.ErrNoRows.
func (r *UserRepository) GetStudentProfile(
	ctx context.Context,
	studentID uuid.UUID,
) (*model.StudentProfile, error) {
	profile := &model.StudentProfile{}
	err := r.db.QueryRowContext(ctx, `
		SELECT to_char(p.date_of_birth, 'YYYY-MM-DD'),
		       p.gender, p.home_address,
		       p.guardian_relationship, p.guardian_email
		FROM users u
		LEFT JOIN student_profiles p ON p.student_id = u.id
		WHERE u.id = $1 AND u.role = 'STUDENT'
	`, studentID).Scan(
		&profile.DateOfBirth,
		&profile.Gender,
		&profile.HomeAddress,
		&profile.GuardianRelationship,
		&profile.GuardianEmail,
	)
	if err != nil {
		return nil, err
	}
	return profile, nil
}

// UpsertStudentProfileTx shares the account creation/update transaction.
// Omitted fields remain unchanged; supplied empty strings become SQL NULL.
func (r *UserRepository) UpsertStudentProfileTx(
	ctx context.Context,
	tx *sql.Tx,
	studentID uuid.UUID,
	profile model.StudentProfile,
) error {
	if tx == nil || studentID == uuid.Nil {
		return fmt.Errorf("student profile requires an account transaction and student ID")
	}
	if profile == (model.StudentProfile{}) {
		return nil
	}

	result, err := tx.ExecContext(ctx, `
		INSERT INTO student_profiles (
			student_id, date_of_birth, gender, home_address,
			guardian_relationship, guardian_email
		)
		SELECT id, NULLIF($2::text, '')::date, NULLIF($3::text, ''),
		       NULLIF($4::text, ''), NULLIF($5::text, ''), NULLIF($6::text, '')
		FROM users
		WHERE id = $1 AND role = 'STUDENT'
		ON CONFLICT (student_id) DO UPDATE SET
			date_of_birth = CASE WHEN $2::text IS NULL
				THEN student_profiles.date_of_birth ELSE EXCLUDED.date_of_birth END,
			gender = CASE WHEN $3::text IS NULL
				THEN student_profiles.gender ELSE EXCLUDED.gender END,
			home_address = CASE WHEN $4::text IS NULL
				THEN student_profiles.home_address ELSE EXCLUDED.home_address END,
			guardian_relationship = CASE WHEN $5::text IS NULL
				THEN student_profiles.guardian_relationship ELSE EXCLUDED.guardian_relationship END,
			guardian_email = CASE WHEN $6::text IS NULL
				THEN student_profiles.guardian_email ELSE EXCLUDED.guardian_email END
	`, studentID, profile.DateOfBirth, profile.Gender, profile.HomeAddress,
		profile.GuardianRelationship, profile.GuardianEmail)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}
