package model

import (
	"time"

	"github.com/google/uuid"
)

// AcademicLifecycleLockKey serializes academic period lifecycle changes
// with operations that must validate against the active period.
const AcademicLifecycleLockKey int64 = 0x5343484f4f4c01

type AcademicSession struct {
	ID               uuid.UUID     `json:"id"`
	Name             string        `json:"name"`
	StartDate        time.Time     `json:"start_date"`
	EndDate          time.Time     `json:"end_date"`
	IsActive         bool          `json:"is_active"`
	LastActiveTermID uuid.NullUUID `json:"-"`
	CreatedAt        time.Time     `json:"created_at"`
	UpdatedAt        time.Time     `json:"updated_at"`
}
