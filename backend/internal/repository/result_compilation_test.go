package repository

import (
	"context"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestCompileClassResultWithUnknownExpectedAttendance(t *testing.T) {
	for _, recorded := range []bool{false, true} {
		name := "no attendance"
		if recorded {
			name = "recorded attendance"
		}
		t.Run(name, func(t *testing.T) {
			f := timetableSeed(t)
			student := uuid.New()
			exec := func(query string, args ...any) {
				t.Helper()
				if _, err := f.db.Exec(query, args...); err != nil {
					t.Fatal(err)
				}
			}
			exec(`INSERT INTO users(id, full_name, email, password_hash, role)
				VALUES ($1, 'Student', 'student@test.invalid', 'unused', 'STUDENT')`, student)
			// Seed the roster without invoking unrelated configuration guards.
			exec(`ALTER TABLE student_enrollments DISABLE TRIGGER USER`)
			exec(`INSERT INTO student_enrollments(student_id, class_id, academic_session_id, term_id)
				VALUES ($1, $2, $3, $4)`, student, f.class, f.session, f.term)
			exec(`ALTER TABLE student_enrollments ENABLE TRIGGER USER`)
			exec(`ALTER TABLE class_teacher_assignments DISABLE TRIGGER USER`)
			exec(`INSERT INTO class_teacher_assignments(teacher_id, class_id, academic_session_id, term_id)
				VALUES ($1, $2, $3, $4)`, f.teacher, f.class, f.session, f.term)
			exec(`ALTER TABLE class_teacher_assignments ENABLE TRIGGER USER`)
			if recorded {
				exec(`INSERT INTO attendance(student_id, class_id, academic_session_id, term_id, date, status, recorded_by)
					VALUES ($1, $2, $3, $4, '2026-02-02', 'PRESENT', $5)`, student, f.class, f.session, f.term, f.teacher)
			}
			ctx := context.Background()
			repo := NewResultRepository(f.db)
			tx, err := repo.BeginWorkflow(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			for _, subject := range []struct{ id, teacher uuid.UUID }{{f.subject, f.teacher}, {f.otherSubject, f.otherTeacher}} {
				result := &model.Result{ID: uuid.New(), StudentID: student, ClassID: f.class,
					AcademicSessionID: f.session, TermID: f.term, SubjectID: subject.id,
					CAScore: 30, ExamScore: 50, TotalScore: 80, Grade: "A", Remark: "Excellent"}
				if err := repo.SaveDraft(ctx, tx, subject.teacher, result, false); err != nil {
					t.Fatal(err)
				}
				p := model.ResultPeriod{ClassID: f.class, AcademicSessionID: f.session, TermID: f.term, SubjectID: subject.id}
				if err := repo.Transition(ctx, tx, subject.teacher, p, "submitted", ""); err != nil {
					t.Fatal(err)
				}
			}
			p := model.ResultPeriod{ClassID: f.class, AcademicSessionID: f.session, TermID: f.term}
			if _, err := repo.CompileClassResult(ctx, tx, f.teacher, p); err != nil {
				t.Fatalf("compile with unknown expected attendance: %v", err)
			}
			review, err := repo.LatestClassResultReview(ctx, tx, p)
			if err != nil {
				t.Fatal(err)
			}
			if len(review.Students) != 1 || len(review.Subjects) != 2 {
				t.Fatalf("incomplete review: %+v", review)
			}
			got := review.Students[0]
			want := 0
			if recorded {
				want = 1
			}
			if got.AttendanceExpected != nil || got.AttendancePresent == nil || *got.AttendancePresent != want ||
				got.AttendanceRecordedCount == nil || *got.AttendanceRecordedCount != want {
				t.Fatalf("incorrect attendance snapshot: %+v", got)
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
