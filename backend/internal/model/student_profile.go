package model

type StudentGender string

const (
	StudentGenderMale   StudentGender = "MALE"
	StudentGenderFemale StudentGender = "FEMALE"
	StudentGenderOther  StudentGender = "OTHER"
)

type GuardianRelationship string

const (
	GuardianRelationshipFather   GuardianRelationship = "FATHER"
	GuardianRelationshipMother   GuardianRelationship = "MOTHER"
	GuardianRelationshipGuardian GuardianRelationship = "GUARDIAN"
	GuardianRelationshipOther    GuardianRelationship = "OTHER"
)

// StudentProfile contains student-only personal information.
// DateOfBirth uses YYYY-MM-DD without a time or timezone.
// Nil fields represent missing historical data; in updates, nil means unchanged.
type StudentProfile struct {
	DateOfBirth          *string               `json:"date_of_birth"`
	Gender               *StudentGender        `json:"gender"`
	HomeAddress          *string               `json:"home_address"`
	GuardianRelationship *GuardianRelationship `json:"guardian_relationship"`
	GuardianEmail        *string               `json:"guardian_email"`
}
