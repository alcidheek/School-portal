package service

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
)

func studentProfileValue[T any](value T) *T {
	return &value
}

func validStudentProfile() model.StudentProfile {
	return model.StudentProfile{
		DateOfBirth:          studentProfileValue("2012-02-29"),
		Gender:               studentProfileValue(model.StudentGenderFemale),
		HomeAddress:          studentProfileValue("12 School Road"),
		GuardianRelationship: studentProfileValue(model.GuardianRelationshipMother),
	}
}

func TestStudentProfileValidationNormalizesNewRegistration(t *testing.T) {
	input := model.StudentProfile{
		DateOfBirth:          studentProfileValue(" 2012-02-29 "),
		Gender:               studentProfileValue(model.StudentGender(" female ")),
		HomeAddress:          studentProfileValue("  12 School Road\nLagos  "),
		GuardianRelationship: studentProfileValue(model.GuardianRelationship(" mother ")),
		GuardianEmail:        studentProfileValue(" Parent@Example.com "),
	}
	got, err := validateStudentProfile(input, true, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if *got.DateOfBirth != "2012-02-29" ||
		*got.Gender != model.StudentGenderFemale ||
		*got.HomeAddress != "12 School Road\nLagos" ||
		*got.GuardianRelationship != model.GuardianRelationshipMother ||
		*got.GuardianEmail != "parent@example.com" {
		t.Fatalf("unexpected normalized profile: %+v", got)
	}
	if *input.GuardianEmail != " Parent@Example.com " {
		t.Fatal("validation mutated the caller's input")
	}
}

func TestStudentProfileValidationRequiresNewStudentFields(t *testing.T) {
	for _, remove := range []func(*model.StudentProfile){
		func(p *model.StudentProfile) { p.DateOfBirth = nil },
		func(p *model.StudentProfile) { p.Gender = nil },
		func(p *model.StudentProfile) { p.HomeAddress = nil },
		func(p *model.StudentProfile) { p.GuardianRelationship = nil },
		func(p *model.StudentProfile) { p.HomeAddress = studentProfileValue("  ") },
	} {
		input := validStudentProfile()
		remove(&input)
		if _, err := validateStudentProfile(input, true, time.Now()); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("missing required information accepted: %v", err)
		}
	}
	if _, err := validateStudentProfile(validStudentProfile(), true, time.Now()); err != nil {
		t.Fatalf("optional guardian email was required: %v", err)
	}
}

func TestStudentProfileValidationPreservesLegacyPartialEdits(t *testing.T) {
	got, err := validateStudentProfile(model.StudentProfile{}, false, time.Now())
	if err != nil || got != (model.StudentProfile{}) {
		t.Fatalf("legacy empty profile rejected: %+v %v", got, err)
	}
	got, err = validateStudentProfile(model.StudentProfile{
		HomeAddress: studentProfileValue("  Updated address  "),
	}, false, time.Now())
	if err != nil || *got.HomeAddress != "Updated address" ||
		got.DateOfBirth != nil || got.Gender != nil ||
		got.GuardianRelationship != nil || got.GuardianEmail != nil {
		t.Fatalf("partial update changed omitted fields: %+v %v", got, err)
	}
	got, err = validateStudentProfile(model.StudentProfile{
		DateOfBirth:          studentProfileValue(""),
		Gender:               studentProfileValue(model.StudentGender("")),
		HomeAddress:          studentProfileValue(""),
		GuardianRelationship: studentProfileValue(model.GuardianRelationship("")),
		GuardianEmail:        studentProfileValue(""),
	}, false, time.Now())
	if err != nil || got.DateOfBirth == nil || got.Gender == nil ||
		got.HomeAddress == nil || got.GuardianRelationship == nil ||
		got.GuardianEmail == nil {
		t.Fatalf("explicit clearing was not preserved: %+v %v", got, err)
	}
}

func TestStudentProfileValidationUsesLagosDateWithoutShiftingBirthDate(t *testing.T) {
	now := time.Date(2026, time.December, 3, 23, 30, 0, 0, time.UTC)
	profile := validStudentProfile()
	profile.DateOfBirth = studentProfileValue("2026-12-04")
	got, err := validateStudentProfile(profile, true, now)
	if err != nil || *got.DateOfBirth != "2026-12-04" {
		t.Fatalf("Lagos current date rejected or shifted: %+v %v", got, err)
	}
	profile.DateOfBirth = studentProfileValue("2026-12-05")
	if _, err := validateStudentProfile(profile, true, now); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("future date accepted: %v", err)
	}
}

func TestStudentProfileValidationRejectsInvalidValues(t *testing.T) {
	for _, change := range []func(*model.StudentProfile){
		func(p *model.StudentProfile) { p.DateOfBirth = studentProfileValue("2012-02-30") },
		func(p *model.StudentProfile) {
			p.DateOfBirth = studentProfileValue("2012-02-29T00:00:00Z")
		},
		func(p *model.StudentProfile) { p.Gender = studentProfileValue(model.StudentGender("unknown")) },
		func(p *model.StudentProfile) {
			p.GuardianRelationship = studentProfileValue(model.GuardianRelationship("unknown"))
		},
		func(p *model.StudentProfile) { p.GuardianEmail = studentProfileValue("invalid-email") },
		func(p *model.StudentProfile) { p.HomeAddress = studentProfileValue(strings.Repeat("x", 2001)) },
		func(p *model.StudentProfile) { p.HomeAddress = studentProfileValue("Address\x00") },
	} {
		input := validStudentProfile()
		change(&input)
		if _, err := validateStudentProfile(input, false, time.Now()); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("invalid supplied information accepted: %v", err)
		}
	}
}
