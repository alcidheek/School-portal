package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"testing"

	"github.com/google/uuid"
)

func TestStudentAttendancePageInvalidInput(t *testing.T) {
	// Invalid requests must fail before opening a database connection.
	repo := &AttendanceRepository{}
	id := uuid.New()
	for _, tc := range []struct {
		name                   string
		student, session, term uuid.UUID
		page                   int
	}{
		{"missing student", uuid.Nil, id, id, 1},
		{"missing session", id, uuid.Nil, id, 1},
		{"missing term", id, id, uuid.Nil, 1},
		{"zero page", id, id, id, 0},
		{"negative page", id, id, id, -1},
		{"excessive page", id, id, id, 1_000_001},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := repo.GetStudentAttendancePage(
				context.Background(),
				tc.student, tc.session, tc.term, tc.page,
			); err == nil {
				t.Fatal("invalid request accepted")
			}
		})
	}
}

func TestStudentAttendancePageHistoricalRecords(t *testing.T) {
	f := timetableSeed(t)
	ctx := context.Background()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.db.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}

	student, otherStudent, emptyStudent := uuid.New(), uuid.New(), uuid.New()
	for i, id := range []uuid.UUID{student, otherStudent, emptyStudent} {
		exec(`
			INSERT INTO users(id, full_name, email, password_hash, role)
			VALUES ($1, $2, $3, 'unused', 'STUDENT')
		`, id, fmt.Sprintf("Attendance Student %d", i),
			fmt.Sprintf("attendance%d@test.invalid", i))
	}

	// Seed only this fixture's roster without unrelated configuration guards.
	exec(`ALTER TABLE student_enrollments DISABLE TRIGGER USER`)
	for _, id := range []uuid.UUID{student, otherStudent, emptyStudent} {
		exec(`
			INSERT INTO student_enrollments(
				student_id, class_id, academic_session_id, term_id
			) VALUES ($1, $2, $3, $4)
		`, id, f.class, f.session, f.term)
	}
	exec(`ALTER TABLE student_enrollments ENABLE TRIGGER USER`)

	dates := []string{
		"2026-02-02", "2026-02-03", "2026-02-04",
		"2026-02-05", "2026-02-06", "2026-02-09",
	}
	for i, date := range dates {
		status := "PRESENT"
		if i >= 4 {
			status = "ABSENT"
		}
		exec(`
			INSERT INTO attendance(
				student_id, class_id, academic_session_id,
				term_id, date, status, recorded_by
			) VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, student, f.class, f.session, f.term, date, status, f.teacher)
	}
	exec(`
		INSERT INTO attendance(
			student_id, class_id, academic_session_id,
			term_id, date, status, recorded_by
		) VALUES ($1, $2, $3, $4, '2026-02-02', 'ABSENT', $5)
	`, otherStudent, f.class, f.session, f.term, f.teacher)

	// Historical viewing must not depend on the period remaining active.
	exec(`UPDATE terms SET is_active = false WHERE id = $1`, f.term)
	exec(`UPDATE academic_sessions SET is_active = false WHERE id = $1`, f.session)

	repo := NewAttendanceRepository(f.db)
	for page, wantLength := range []int{5, 1, 0} {
		got, err := repo.GetStudentAttendancePage(
			ctx, student, f.session, f.term, page+1,
		)
		if err != nil {
			t.Fatal(err)
		}
		if got.Page != page+1 || got.PageSize != 5 ||
			got.Total != 6 || len(got.Attendance) != wantLength {
			t.Fatalf("incorrect page: %+v", got)
		}
		if got.Summary.PresentDays != 4 || got.Summary.AbsentDays != 2 ||
			got.Summary.AttendanceRate == nil ||
			math.Abs(*got.Summary.AttendanceRate-100.0*4/6) > 0.000001 {
			t.Fatalf("incorrect term summary: %+v", got.Summary)
		}
		for i, record := range got.Attendance {
			wantDate := dates[len(dates)-1-page*5-i]
			if record.StudentID != student || record.Date != wantDate {
				t.Fatalf("incorrect student or date: %+v", record)
			}
		}
	}

	empty, err := repo.GetStudentAttendancePage(
		ctx, emptyStudent, f.session, f.term, 1,
	)
	if err != nil {
		t.Fatal(err)
	}
	if empty.Total != 0 || empty.Attendance == nil ||
		len(empty.Attendance) != 0 ||
		empty.Summary.PresentDays != 0 ||
		empty.Summary.AbsentDays != 0 ||
		empty.Summary.AttendanceRate != nil {
		t.Fatalf("misleading empty attendance: %+v", empty)
	}

	for _, tc := range []struct {
		student, session, term uuid.UUID
	}{
		{uuid.New(), f.session, f.term},
		{student, f.session, f.otherTerm},
		{student, f.otherSession, f.term},
	} {
		if _, err := repo.GetStudentAttendancePage(
			ctx, tc.student, tc.session, tc.term, 1,
		); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("unauthorized enrollment returned %v", err)
		}
	}
}
