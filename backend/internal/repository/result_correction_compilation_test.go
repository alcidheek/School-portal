package repository

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestSelectiveCorrectionFiveSubjectsCompletenessAndRanking(t *testing.T) {
	f := timetableSeed(t)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := f.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	admin := uuid.New()
	exec(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,'Admin','admin@test.invalid','unused','ADMIN')`, admin)
	students := []uuid.UUID{uuid.New(), uuid.New(), uuid.New()}
	for i, id := range students {
		exec(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,$2,$3,'unused','STUDENT')`, id, fmt.Sprintf("Student %d", i), fmt.Sprintf("s%d@test.invalid", i))
		exec(`INSERT INTO student_enrollments(student_id,class_id,academic_session_id,term_id) VALUES($1,$2,$3,$4)`, id, f.class, f.session, f.term)
	}
	subjects := []uuid.UUID{f.subject, f.otherSubject}
	for _, name := range []string{"Agric", "Basic Science", "Basic Technology"} {
		id := uuid.New()
		subjects = append(subjects, id)
		exec(`INSERT INTO subjects(id,name) VALUES($1,$2)`, id, name)
		exec(`INSERT INTO class_subject_offerings(class_id,academic_session_id,term_id,subject_id,created_by) VALUES($1,$2,$3,$4,$5)`, f.class, f.session, f.term, id, f.teacher)
		exec(`INSERT INTO teacher_subject_assignments(teacher_id,class_id,subject_id,academic_session_id,term_id) VALUES($1,$2,$3,$4,$5)`, f.teacher, f.class, id, f.session, f.term)
	}
	ctx := context.Background()
	repo := NewResultRepository(f.db)
	tx, err := repo.BeginWorkflow(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	p := model.ResultPeriod{ClassID: f.class, AcademicSessionID: f.session, TermID: f.term}
	var corrected model.Result
	var first *model.ClassResultVersion
	for _, subject := range subjects {
		actor := f.teacher
		if subject == f.otherSubject {
			actor = f.otherTeacher
		}
		for i, student := range students {
			ca := 30.0
			if i == 2 {
				ca = 20
			}
			r := model.Result{ID: uuid.New(), StudentID: student, SubjectID: subject, ClassID: f.class, AcademicSessionID: f.session, TermID: f.term, CAScore: ca, ExamScore: 50, TotalScore: ca + 50, Grade: "A", Remark: "Excellent"}
			must(repo.SaveDraft(ctx, tx, actor, &r, false))
			if subject == subjects[2] && i == 0 {
				corrected = r
			}
		}
		p.SubjectID = subject
		if subject == subjects[2] {
			// A missing student's result must block submission, not become zero.
			_, err = tx.Exec(`SAVEPOINT missing_score`)
			must(err)
			_, err = tx.Exec(`DELETE FROM results WHERE student_id=$1 AND subject_id=$2`, students[2], subject)
			must(err)
			err = repo.Transition(ctx, tx, actor, p, "submitted", "")
			if !errors.Is(err, ErrResultWorkflowConflict) {
				t.Fatalf("missing score: %v", err)
			}
			_, err = tx.Exec(`ROLLBACK TO SAVEPOINT missing_score`)
			must(err)
		}
		must(repo.Transition(ctx, tx, actor, p, "submitted", ""))
		first, err = repo.CompileClassResultAfterSubmission(ctx, tx, actor, p)
		must(err)
	}
	if first == nil {
		t.Fatal("five subjects did not compile")
	}
	before, err := repo.ClassResultReview(ctx, tx, first.ID)
	must(err)
	positions := map[uuid.UUID]int{}
	for _, s := range before.Students {
		positions[s.Student.ID] = s.ClassPosition
	}
	if positions[students[0]] != 1 || positions[students[1]] != 1 || positions[students[2]] != 3 {
		t.Fatalf("competition ranking lost ties: %v", positions)
	}
	_, err = repo.ReturnClassResult(ctx, tx, admin, first.ID, "Correct Agric", subjects[2])
	must(err)
	corrected.CAScore, corrected.ExamScore, corrected.TotalScore = 20, 40, 60
	corrected.Grade, corrected.Remark = "B", "Very Good"
	must(repo.SaveDraft(ctx, tx, f.teacher, &corrected, true))
	p.SubjectID = subjects[2]
	must(repo.Transition(ctx, tx, f.teacher, p, "submitted", ""))
	second, err := repo.CompileClassResultAfterSubmission(ctx, tx, f.teacher, p)
	must(err)
	if second == nil || second.VersionNumber != 2 {
		t.Fatal("Agric resubmission did not automatically compile v2")
	}
	after, err := repo.ClassResultReview(ctx, tx, second.ID)
	must(err)
	wantTotal := map[uuid.UUID]float64{students[0]: 380, students[1]: 400, students[2]: 350}
	wantPosition := map[uuid.UUID]int{students[0]: 2, students[1]: 1, students[2]: 3}
	for _, s := range after.Students {
		if s.TotalScore != wantTotal[s.Student.ID] || s.AverageScore != wantTotal[s.Student.ID]/5 || s.ClassPosition != wantPosition[s.Student.ID] {
			t.Fatalf("incorrect recalculation: %+v", s)
		}
	}
	var untouched int
	must(tx.QueryRow(`SELECT count(*) FROM result_batches WHERE subject_id<>$1 AND status='submitted'`, subjects[2]).Scan(&untouched))
	if untouched != 4 {
		t.Fatalf("unaffected submitted subjects: %d", untouched)
	}
}
