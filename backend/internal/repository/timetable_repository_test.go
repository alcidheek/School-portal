package repository

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

// Every pooled connection uses the same random, test-owned schema. This allows
// real concurrent transactions without touching application tables or migration
// history. Run only against a dedicated TEST_DATABASE_URL with extension rights.
type timetableSchemaConnector struct {
	driver.Connector
	schema string
}

func (c timetableSchemaConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	exec, ok := conn.(driver.ExecerContext)
	if !ok {
		conn.Close()
		return nil, errors.New("PostgreSQL driver does not support session configuration")
	}
	_, err = exec.ExecContext(ctx, "SET search_path TO "+pq.QuoteIdentifier(c.schema)+", public", nil)
	if err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

func timetableDatabase(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to run PostgreSQL timetable tests")
	}
	base, err := pq.NewConnector(dsn)
	if err != nil {
		t.Fatal(err)
	}
	admin := sql.OpenDB(base)
	schema := "timetable_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+pq.QuoteIdentifier(schema)); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	db := sql.OpenDB(timetableSchemaConnector{Connector: base, schema: schema})
	db.SetMaxOpenConns(5)
	t.Cleanup(func() {
		db.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if _, err := admin.ExecContext(ctx, "DROP SCHEMA "+pq.QuoteIdentifier(schema)+" CASCADE"); err != nil {
			t.Errorf("clean test schema: %v", err)
		}
		admin.Close()
	})
	files, err := filepath.Glob(filepath.Join("..", "..", "migrations", "*.sql"))
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(files)
	for _, path := range files {
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.ExecContext(ctx, string(content)); err != nil {
			tx.Rollback()
			t.Fatalf("migration %s: %v", filepath.Base(path), err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	return db
}

type timetableDBFixture struct {
	db                                                              *sql.DB
	repo                                                            *TimetableRepository
	session, otherSession, term, otherTerm, foreignTerm             uuid.UUID
	class, otherClass, subject, otherSubject, teacher, otherTeacher uuid.UUID
}

func timetableSeed(t *testing.T) *timetableDBFixture {
	t.Helper()
	db := timetableDatabase(t)
	f := &timetableDBFixture{db: db, repo: NewTimetableRepository(db),
		session: uuid.New(), otherSession: uuid.New(), term: uuid.New(), otherTerm: uuid.New(), foreignTerm: uuid.New(),
		class: uuid.New(), otherClass: uuid.New(), subject: uuid.New(), otherSubject: uuid.New(), teacher: uuid.New(), otherTeacher: uuid.New()}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES
		($1,'Teacher One','one@test.invalid','unused','TEACHER'),($2,'Teacher Two','two@test.invalid','unused','TEACHER')`, f.teacher, f.otherTeacher)
	exec(`INSERT INTO academic_sessions(id,name,start_date,end_date,is_active) VALUES
		($1,'2026/2027','2026-01-01','2026-12-31',true),($2,'2027/2028','2027-01-01','2027-12-31',false)`, f.session, f.otherSession)
	exec(`INSERT INTO terms(id,academic_session_id,name,start_date,end_date,is_active) VALUES
		($1,$4,'FIRST_TERM','2026-01-01','2026-04-01',true),
		($2,$4,'SECOND_TERM','2026-05-01','2026-08-01',false),
		($3,$5,'FIRST_TERM','2027-01-01','2027-04-01',false)`, f.term, f.otherTerm, f.foreignTerm, f.session, f.otherSession)
	exec(`INSERT INTO classes(id,name,level) VALUES($1,'JSS 1A','JSS 1'),($2,'JSS 1B','JSS 1')`, f.class, f.otherClass)
	exec(`INSERT INTO subjects(id,name) VALUES($1,'Mathematics'),($2,'English')`, f.subject, f.otherSubject)
	exec(`INSERT INTO class_subject_offerings(class_id,academic_session_id,term_id,subject_id,created_by)
		SELECT c.id,t.academic_session_id,t.id,s.id,$1 FROM classes c CROSS JOIN terms t CROSS JOIN subjects s`, f.teacher)
	exec(`INSERT INTO teacher_subject_assignments(teacher_id,class_id,subject_id,academic_session_id,term_id)
		SELECT CASE WHEN o.subject_id=$1 THEN $2::uuid ELSE $3::uuid END,
		o.class_id,o.subject_id,o.academic_session_id,o.term_id FROM class_subject_offerings o`, f.subject, f.teacher, f.otherTeacher)
	return f
}

func (f *timetableDBFixture) entry() model.TimetableEntry {
	return model.TimetableEntry{ID: uuid.New(), AcademicSessionID: f.session, TermID: f.term,
		ClassID: f.class, SubjectID: f.subject, TeacherID: f.teacher,
		DayOfWeek: model.TimetableMonday, StartTime: "08:00:00", EndTime: "09:00:00"}
}

func TestTimetableRepositoryCRUDAndQueries(t *testing.T) {
	f := timetableSeed(t)
	ctx := context.Background()
	first := f.entry()
	if err := f.repo.Create(ctx, &first); err != nil {
		t.Fatal(err)
	}
	got, err := f.repo.GetByID(ctx, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.StartTime != "08:00:00" || got.ClassName != "JSS 1A" || got.SubjectName != "Mathematics" || got.AcademicSessionName != "2026/2027" || got.TermName != model.FirstTerm || got.CreatedAt.IsZero() {
		t.Fatalf("details: %+v", got)
	}
	// Updating without moving the lesson must not conflict with itself.
	if err := f.repo.Update(ctx, &first); err != nil {
		t.Fatalf("self update: %v", err)
	}
	second := f.entry()
	second.StartTime, second.EndTime = "09:00:00", "10:00:00"
	if err := f.repo.Create(ctx, &second); err != nil {
		t.Fatalf("back-to-back: %v", err)
	}
	third := f.entry()
	third.DayOfWeek = model.TimetableTuesday
	if err := f.repo.Create(ctx, &third); err != nil {
		t.Fatal(err)
	}
	for name, query := range map[string]func() ([]model.TimetableEntryDetails, error){
		"period": func() ([]model.TimetableEntryDetails, error) {
			return f.repo.ListBySessionAndTerm(ctx, f.session, f.term)
		},
		"class": func() ([]model.TimetableEntryDetails, error) { return f.repo.ListByClassAndTerm(ctx, f.class, f.term) },
		"teacher": func() ([]model.TimetableEntryDetails, error) {
			return f.repo.ListByTeacherAndTerm(ctx, f.teacher, f.term)
		},
	} {
		entries, err := query()
		if err != nil || len(entries) != 3 {
			t.Fatalf("%s: entries=%v error=%v", name, entries, err)
		}
		if entries[0].ID != first.ID || entries[1].ID != second.ID || entries[2].ID != third.ID {
			t.Fatalf("%s sorting: %+v", name, entries)
		}
	}
	entries, err := f.repo.CurrentTeacherSchedule(ctx, f.teacher, model.TimetableMonday)
	if err != nil || len(entries) != 2 {
		t.Fatalf("today: %+v %v", entries, err)
	}
	entries, err = f.repo.CurrentTeacherSchedule(ctx, f.otherTeacher, 0)
	if err != nil || entries == nil || len(entries) != 0 {
		t.Fatalf("teacher isolation: %+v %v", entries, err)
	}
	entries, err = f.repo.Upcoming(ctx, model.TimetableTimeWindow{AcademicSessionID: f.session,
		TermID: f.term, DayOfWeek: model.TimetableMonday, StartTime: "08:00:00", EndTime: "09:00:00"})
	if err != nil || len(entries) != 1 || entries[0].ID != first.ID {
		t.Fatalf("half-open upcoming: %+v %v", entries, err)
	}
	first.StartTime, first.EndTime = "10:00:00", "11:00:00"
	if err := f.repo.Update(ctx, &first); err != nil {
		t.Fatal(err)
	}
	if first.UpdatedAt.Before(first.CreatedAt) {
		t.Fatal("invalid timestamps")
	}
	if err := f.repo.Delete(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.GetByID(ctx, first.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("deleted entry: %v", err)
	}
	if err := f.repo.Delete(ctx, first.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("delete missing: %v", err)
	}
	if err := f.repo.Update(ctx, &first); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("update missing: %v", err)
	}
}

func TestTimetableRepositoryOverlapAndIndependentTerms(t *testing.T) {
	f := timetableSeed(t)
	ctx := context.Background()
	first := f.entry()
	if err := f.repo.Create(ctx, &first); err != nil {
		t.Fatal(err)
	}
	classConflict := f.entry()
	classConflict.SubjectID, classConflict.TeacherID = f.otherSubject, f.otherTeacher
	classConflict.StartTime, classConflict.EndTime = "08:30:00", "09:30:00"
	if err := f.repo.Create(ctx, &classConflict); !errors.Is(err, ErrTimetableOverlap) {
		t.Fatalf("class overlap: %v", err)
	}
	teacherConflict := f.entry()
	teacherConflict.ClassID = f.otherClass
	if err := f.repo.Create(ctx, &teacherConflict); !errors.Is(err, ErrTimetableOverlap) {
		t.Fatalf("teacher overlap: %v", err)
	}
	adjacent := f.entry()
	adjacent.StartTime, adjacent.EndTime = "09:00:00", "10:00:00"
	if err := f.repo.Create(ctx, &adjacent); err != nil {
		t.Fatal(err)
	}
	adjacent.StartTime = "08:59:59"
	if err := f.repo.Update(ctx, &adjacent); !errors.Is(err, ErrTimetableOverlap) {
		t.Fatalf("update overlap: %v", err)
	}
	for _, period := range []struct{ session, term uuid.UUID }{{f.session, f.otherTerm}, {f.otherSession, f.foreignTerm}} {
		e := f.entry()
		e.AcademicSessionID, e.TermID = period.session, period.term
		if err := f.repo.Create(ctx, &e); err != nil {
			t.Fatalf("independent term: %v", err)
		}
	}
	entries, err := f.repo.CurrentTeacherSchedule(ctx, f.teacher, 0)
	if err != nil || len(entries) != 2 {
		t.Fatalf("active period filtering: %+v %v", entries, err)
	}
}

func TestTimetableRepositoryDatabaseValidation(t *testing.T) {
	f := timetableSeed(t)
	ctx := context.Background()
	for _, tc := range []struct {
		name   string
		change func(*model.TimetableEntry)
		want   error
	}{
		{"Sunday", func(e *model.TimetableEntry) { e.DayOfWeek = 0 }, ErrTimetableInvalidSchedule},
		{"Saturday", func(e *model.TimetableEntry) { e.DayOfWeek = 6 }, ErrTimetableInvalidSchedule},
		{"equal times", func(e *model.TimetableEntry) { e.EndTime = e.StartTime }, ErrTimetableInvalidSchedule},
		{"reverse times", func(e *model.TimetableEntry) { e.EndTime = "07:00:00" }, ErrTimetableInvalidSchedule},
		{"bad time", func(e *model.TimetableEntry) { e.StartTime = "invalid" }, ErrTimetableInvalidSchedule},
		{"wrong teacher assignment", func(e *model.TimetableEntry) { e.TeacherID = f.otherTeacher }, ErrTimetableAssignment},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := f.entry()
			tc.change(&e)
			if err := f.repo.Create(ctx, &e); !errors.Is(err, tc.want) {
				t.Fatalf("want %v, got %v", tc.want, err)
			}
		})
	}
	// Keep only one violated relationship at a time so FK trigger ordering does
	// not determine the error expected by these checks.
	if _, err := f.db.Exec(`DELETE FROM teacher_subject_assignments WHERE class_id=$1 AND subject_id=$2 AND term_id=$3`, f.class, f.otherSubject, f.term); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(`DELETE FROM class_subject_offerings WHERE class_id=$1 AND subject_id=$2 AND term_id=$3`, f.class, f.otherSubject, f.term); err != nil {
		t.Fatal(err)
	}
	e := f.entry()
	e.SubjectID, e.TeacherID = f.otherSubject, f.otherTeacher
	if err := f.repo.Create(ctx, &e); !errors.Is(err, ErrTimetableOffering) && !errors.Is(err, ErrTimetableAssignment) {
		t.Fatalf("invalid offering: %v", err)
	}
	e = f.entry()
	e.AcademicSessionID = f.otherSession
	if err := f.repo.Create(ctx, &e); err == nil {
		t.Fatal("session/term mismatch accepted")
	}
	if _, err := f.db.Exec(`UPDATE users SET is_active=false WHERE id=$1`, f.teacher); err != nil {
		t.Fatal(err)
	}
	e = f.entry()
	if err := f.repo.Create(ctx, &e); !errors.Is(err, ErrTimetableInactiveTeacher) {
		t.Fatalf("inactive teacher: %v", err)
	}
	if _, err := f.db.Exec(`UPDATE users SET is_active=true,role='STUDENT' WHERE id=$1`, f.teacher); err != nil {
		t.Fatal(err)
	}
	if err := f.repo.Create(ctx, &e); !errors.Is(err, ErrTimetableInactiveTeacher) {
		t.Fatalf("nonteacher: %v", err)
	}
}

func TestTimetableRepositoryProtectsReferencedConfiguration(t *testing.T) {
	f := timetableSeed(t)
	e := f.entry()
	if err := f.repo.Create(context.Background(), &e); err != nil {
		t.Fatal(err)
	}
	_, err := f.db.Exec(`DELETE FROM teacher_subject_assignments WHERE teacher_id=$1 AND class_id=$2 AND subject_id=$3 AND term_id=$4`, f.teacher, f.class, f.subject, f.term)
	// PostgreSQL 18 reports RESTRICT deletes as restrict_violation (23001).
	var pg *pq.Error
	if !errors.As(err, &pg) || (pg.Code != "23503" && pg.Code != "23001") {
		t.Fatalf("expected referential restriction, got %v", err)
	}
	_, err = f.db.Exec(`UPDATE teacher_subject_assignments SET teacher_id=$1 WHERE teacher_id=$2 AND class_id=$3 AND subject_id=$4 AND term_id=$5`, f.otherTeacher, f.teacher, f.class, f.subject, f.term)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := f.repo.GetByID(context.Background(), e.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.TeacherID != f.otherTeacher {
		t.Fatal("timetable did not follow teacher reassignment")
	}
	previous, err := f.repo.CurrentTeacherSchedule(context.Background(), f.teacher, 0)
	if err != nil || len(previous) != 0 {
		t.Fatalf("previous teacher retained reassigned lesson: %+v %v", previous, err)
	}
	current, err := f.repo.CurrentTeacherSchedule(context.Background(), f.otherTeacher, 0)
	if err != nil || len(current) != 1 || current[0].ID != e.ID {
		t.Fatalf("new teacher did not receive reassigned lesson: %+v %v", current, err)
	}
}

func TestTimetableRepositoryConcurrentOverlap(t *testing.T) {
	for _, conflict := range []string{"class", "teacher"} {
		t.Run(conflict, func(t *testing.T) {
			f := timetableSeed(t)
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			tx, err := f.db.BeginTx(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			first := f.entry()
			_, err = tx.ExecContext(ctx, `INSERT INTO timetable_entries
			(id,academic_session_id,term_id,class_id,subject_id,teacher_id,day_of_week,start_time,end_time)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8::time,$9::time)`, first.ID, first.AcademicSessionID,
				first.TermID, first.ClassID, first.SubjectID, first.TeacherID, first.DayOfWeek, first.StartTime, first.EndTime)
			if err != nil {
				t.Fatal(err)
			}
			second := f.entry()
			if conflict == "class" {
				second.SubjectID, second.TeacherID = f.otherSubject, f.otherTeacher
			} else {
				second.ClassID = f.otherClass
			}
			started, result := make(chan struct{}), make(chan error, 1)
			go func() { close(started); result <- f.repo.Create(ctx, &second) }()
			<-started
			select {
			case err := <-result:
				t.Fatalf("overlapping insert completed before first transaction resolved: %v", err)
			case <-time.After(100 * time.Millisecond):
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-result:
				if !errors.Is(err, ErrTimetableOverlap) {
					t.Fatalf("concurrent %s overlap: %v", conflict, err)
				}
			case <-ctx.Done():
				t.Fatal("concurrent insert did not finish")
			}
			var count int
			if err := f.db.QueryRowContext(ctx, `SELECT count(*) FROM timetable_entries`).Scan(&count); err != nil || count != 1 {
				t.Fatalf("count=%d error=%v", count, err)
			}
		})
	}
}

func TestTimetableDatabaseErrorMapping(t *testing.T) {
	for _, tc := range []struct {
		code, constraint string
		want             error
	}{
		{"23P01", "timetable_class_overlap", ErrTimetableOverlap},
		{"23P01", "timetable_teacher_overlap", ErrTimetableOverlap},
		{"23503", "timetable_term_context_fk", ErrTermSessionMismatch},
		{"23503", "timetable_offering_fk", ErrTimetableOffering},
		{"23503", "timetable_assignment_fk", ErrTimetableAssignment},
		{"23503", "timetable_entries_class_id_fkey", ErrTimetableInvalidReference},
		{"23514", "timetable_time_check", ErrTimetableInvalidSchedule},
		{"22007", "", ErrTimetableInvalidSchedule},
		{"P6021", "", ErrTimetableInactiveTeacher},
	} {
		if got := timetableDatabaseError(&pq.Error{Code: pq.ErrorCode(tc.code), Constraint: tc.constraint}); !errors.Is(got, tc.want) {
			t.Fatalf("%s/%s: %v", tc.code, tc.constraint, got)
		}
	}
	if got := timetableDatabaseError(sql.ErrNoRows); !errors.Is(got, sql.ErrNoRows) {
		t.Fatalf("missing row: %v", got)
	}
	if got := timetableDatabaseError(nil); got != nil {
		t.Fatal(got)
	}
}
