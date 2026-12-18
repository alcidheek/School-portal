package service

import (
	"fmt"
	"strings"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
)

// required applies only to new student registration.
// Nil fields remain unchanged during edits; empty strings clear optional data.
func validateStudentProfile(
	profile model.StudentProfile,
	required bool,
	now time.Time,
) (model.StudentProfile, error) {
	if profile.DateOfBirth != nil {
		value := strings.TrimSpace(*profile.DateOfBirth)
		if value != "" {
			date, err := time.Parse(time.DateOnly, value)
			if err != nil || date.Format(time.DateOnly) != value {
				return model.StudentProfile{}, fmt.Errorf(
					"%w: date of birth must use YYYY-MM-DD", ErrInvalidInput,
				)
			}
			location, err := time.LoadLocation("Africa/Lagos")
			if err != nil {
				return model.StudentProfile{}, fmt.Errorf("load school timezone: %w", err)
			}
			if value > now.In(location).Format(time.DateOnly) {
				return model.StudentProfile{}, fmt.Errorf(
					"%w: date of birth cannot be in the future", ErrInvalidInput,
				)
			}
		}
		profile.DateOfBirth = &value
	}

	if profile.Gender != nil {
		value := model.StudentGender(strings.ToUpper(strings.TrimSpace(string(*profile.Gender))))
		switch value {
		case "", model.StudentGenderMale, model.StudentGenderFemale, model.StudentGenderOther:
		default:
			return model.StudentProfile{}, fmt.Errorf("%w: invalid gender", ErrInvalidInput)
		}
		profile.Gender = &value
	}

	if profile.HomeAddress != nil {
		value := strings.TrimSpace(*profile.HomeAddress)
		if len([]rune(value)) > 2000 || strings.ContainsRune(value, '\x00') {
			return model.StudentProfile{}, fmt.Errorf(
				"%w: home address must not exceed 2000 characters or contain null characters",
				ErrInvalidInput,
			)
		}
		profile.HomeAddress = &value
	}

	if profile.GuardianRelationship != nil {
		value := model.GuardianRelationship(
			strings.ToUpper(strings.TrimSpace(string(*profile.GuardianRelationship))),
		)
		switch value {
		case "",
			model.GuardianRelationshipFather,
			model.GuardianRelationshipMother,
			model.GuardianRelationshipGuardian,
			model.GuardianRelationshipOther:
		default:
			return model.StudentProfile{}, fmt.Errorf(
				"%w: invalid guardian relationship", ErrInvalidInput,
			)
		}
		profile.GuardianRelationship = &value
	}

	if profile.GuardianEmail != nil {
		value := strings.TrimSpace(*profile.GuardianEmail)
		if value != "" {
			normalized, err := normalizeUserEmail(value)
			if err != nil {
				return model.StudentProfile{}, fmt.Errorf(
					"%w: guardian email must be valid when provided", ErrInvalidInput,
				)
			}
			value = normalized
		}
		profile.GuardianEmail = &value
	}

	if required && (profile.DateOfBirth == nil || *profile.DateOfBirth == "" ||
		profile.Gender == nil || *profile.Gender == "" ||
		profile.HomeAddress == nil || *profile.HomeAddress == "" ||
		profile.GuardianRelationship == nil || *profile.GuardianRelationship == "") {
		return model.StudentProfile{}, fmt.Errorf(
			"%w: date of birth, gender, home address and guardian relationship are required",
			ErrInvalidInput,
		)
	}

	return profile, nil
}
