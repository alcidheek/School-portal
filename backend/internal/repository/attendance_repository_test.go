package repository

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

// Exercise transaction outcomes through database/sql without a running server.
type attendanceDB struct {
	inserts               int
	failure               error
	policyRejected        bool
	committed, rolledBack bool
	historyQuery          string
	historyArgs           []driver.NamedValue
}

func (d *attendanceDB) Connect(context.Context) (driver.Conn, error) { return d, nil }
func (d *attendanceDB) Driver() driver.Driver                        { return d }
func (d *attendanceDB) Open(string) (driver.Conn, error)             { return d, nil }
func (d *attendanceDB) Close() error                                 { return nil }
func (d *attendanceDB) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected prepare")
}
func (d *attendanceDB) Begin() (driver.Tx, error) { return d, nil }
func (d *attendanceDB) Commit() error             { d.committed = true; return nil }
func (d *attendanceDB) Rollback() error           { d.rolledBack = true; return nil }
func (d *attendanceDB) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	return driver.RowsAffected(1), nil
}
func (d *attendanceDB) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	if strings.Contains(query, "COUNT(*) FILTER") {
		d.historyQuery = query
		d.historyArgs = append([]driver.NamedValue(nil), args...)
		return &attendanceHistoryRows{}, nil
	}
	if strings.Contains(query, "SELECT EXISTS") {
		return &attendanceEligibilityRows{eligible: !d.policyRejected}, nil
	}
	if strings.Contains(query, "count(*)") {
		return &attendanceCountRows{}, nil
	}
	d.inserts++
	if d.inserts == 2 && d.failure != nil {
		return nil, d.failure
	}
	return &attendanceRows{}, nil
}

type attendanceEligibilityRows struct {
	done     bool
	eligible bool
}

func (r *attendanceEligibilityRows) Columns() []string { return []string{"exists"} }
func (r *attendanceEligibilityRows) Close() error      { return nil }
func (r *attendanceEligibilityRows) Next(v []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	v[0] = r.eligible
	return nil
}

type attendanceCountRows struct{ done bool }

func (r *attendanceCountRows) Columns() []string { return []string{"count"} }
func (r *attendanceCountRows) Close() error      { return nil }
func (r *attendanceCountRows) Next(v []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	v[0] = int64(2)
	return nil
}

type attendanceRows struct{ done bool }

func (r *attendanceRows) Columns() []string { return []string{"created_at", "updated_at"} }
func (r *attendanceRows) Close() error      { return nil }
func (r *attendanceRows) Next(values []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	values[0] = time.Now()
	values[1] = time.Now()
	return nil
}

type attendanceHistoryRows struct{ row int }

func (r *attendanceHistoryRows) Columns() []string { return []string{"date", "present", "absent"} }
func (r *attendanceHistoryRows) Close() error      { return nil }
func (r *attendanceHistoryRows) Next(values []driver.Value) error {
	entries := []model.AttendanceHistoryEntry{
		{Date: "2026-10-12", Present: 18, Absent: 2},
		{Date: "2026-10-09", Present: 16, Absent: 4},
	}
	if r.row >= len(entries) {
		return io.EOF
	}
	entry := entries[r.row]
	r.row++
	values[0], values[1], values[2] = entry.Date, int64(entry.Present), int64(entry.Absent)
	return nil
}

func TestAttendanceBatchTransaction(t *testing.T) {
	for _, name := range []string{"commit", "duplicate", "insert failure", "policy rejected"} {
		t.Run(name, func(t *testing.T) {
			d := &attendanceDB{}
			switch name {
			case "duplicate":
				d.failure = &pq.Error{Code: "23505", Constraint: "unique_student_attendance_date"}
			case "insert failure":
				d.failure = errors.New("insert failed")
			case "policy rejected":
				d.policyRejected = true
			}
			db := sql.OpenDB(d)
			defer db.Close()
			err := NewAttendanceRepository(db).CreateBatch(context.Background(), make([]model.Attendance, 2))
			if name == "commit" {
				if err != nil || !d.committed || d.rolledBack {
					t.Fatalf("unexpected commit outcome: %v", err)
				}
			} else {
				if err == nil || d.committed || !d.rolledBack {
					t.Fatalf("failed insert did not roll back: %v", err)
				}
				if name == "duplicate" && !errors.Is(err, ErrDuplicateAttendance) {
					t.Fatalf("duplicate not mapped: %v", err)
				}
				if name == "policy rejected" && (!errors.Is(err, ErrAttendancePolicy) || d.inserts != 0) {
					t.Fatalf("ineligible attendance was not rejected before inserts: err=%v inserts=%d", err, d.inserts)
				}
			}
		})
	}
}

func TestAttendanceHistoryByClass(t *testing.T) {
	dbState := &attendanceDB{}
	db := sql.OpenDB(dbState)
	defer db.Close()

	classID, sessionID, termID := uuid.New(), uuid.New(), uuid.New()
	history, err := NewAttendanceRepository(db).GetHistoryByClass(context.Background(), classID, sessionID, termID)
	if err != nil {
		t.Fatal(err)
	}
	want := []model.AttendanceHistoryEntry{
		{Date: "2026-10-12", Present: 18, Absent: 2},
		{Date: "2026-10-09", Present: 16, Absent: 4},
	}
	if len(history) != len(want) || history[0] != want[0] || history[1] != want[1] {
		t.Fatalf("unexpected history: %+v", history)
	}
	for _, clause := range []string{"class_id = $1", "academic_session_id = $2", "term_id = $3", "GROUP BY date", "ORDER BY date DESC"} {
		if !strings.Contains(dbState.historyQuery, clause) {
			t.Errorf("history query missing %q: %s", clause, dbState.historyQuery)
		}
	}
	if len(dbState.historyArgs) != 3 || fmt.Sprint(dbState.historyArgs[0].Value) != classID.String() || fmt.Sprint(dbState.historyArgs[1].Value) != sessionID.String() || fmt.Sprint(dbState.historyArgs[2].Value) != termID.String() {
		t.Fatalf("history query received unexpected filters: %+v", dbState.historyArgs)
	}
}
