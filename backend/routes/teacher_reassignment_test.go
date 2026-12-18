package routes

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func applyTeacherReassignmentMigrations(t *testing.T, f *ownershipFixture) {
	t.Helper()
	for _, name := range []string{
		"025_class_result_workflow.sql",
		"026_class_result_attendance_snapshot.sql",
		"027_audited_teacher_reassignment.sql",
	} {
		data, err := os.ReadFile(filepath.Join("..", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		tx, err := f.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(string(data)); err != nil {
			tx.Rollback()
			t.Fatalf("apply %s: %v", name, err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatalf("commit %s: %v", name, err)
		}
	}
}

func submitTeacherReassignmentFixtureResult(t *testing.T, f *ownershipFixture) {
	t.Helper()
	activateAttendancePeriod(t, f)
	expectOwnershipStatus(t, f.draft(t, "teacherA", "studentA", "math", 30, 50), 201)
	expectOwnershipStatus(t, f.transition(t, "teacherA", "math", "submit", ""), 200)
}

func teacherReassignmentRequest(t *testing.T, f *ownershipFixture, category, reason, customReason string) *httptest.ResponseRecorder {
	t.Helper()
	path := "/api/v1/admin/classes/" + f.ids["classA"].String() + "/teacher-reassignments"
	body := map[string]any{
		"academic_session_id": f.ids["sessionA"],
		"term_id":             f.ids["termA"],
		"category":            category,
		"teacher_id":          f.users["unassigned"].ID,
		"reason_code":         reason,
		"custom_reason":       customReason,
	}
	if category == "subject_teachers" {
		body["subject_id"] = f.ids["math"]
	}
	return f.call(t, "admin", "POST", path, workflowJSON(t, body))
}

func TestTeacherReassignmentValidatesAuthorizationAndOtherReason(t *testing.T) {
	f := newOwnershipFixture(t)
	applyTeacherReassignmentMigrations(t, f)
	activateAttendancePeriod(t, f)
	path := "/api/v1/admin/classes/" + f.ids["classA"].String() + "/teacher-reassignments"
	body := map[string]any{
		"academic_session_id": f.ids["sessionA"],
		"term_id":             f.ids["termA"],
		"subject_id":          f.ids["math"],
		"category":            "subject_teachers",
		"teacher_id":          f.users["unassigned"].ID,
		"reason_code":         "Staff Transfer",
		"custom_reason":       "",
	}
	expectOwnershipStatus(t, f.call(t, "teacherA", "POST", path, workflowJSON(t, body)), 403)

	body["reason_code"] = "Other"
	body["custom_reason"] = "   "
	expectOwnershipStatus(t, f.call(t, "admin", "POST", path, workflowJSON(t, body)), 400)

	body["reason_code"] = "Staff Transfer"
	body["custom_reason"] = "unexpected explanation"
	expectOwnershipStatus(t, f.call(t, "admin", "POST", path, workflowJSON(t, body)), 400)

	var assignment uuid.UUID
	if err := f.db.QueryRow(`SELECT teacher_id FROM teacher_subject_assignments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&assignment); err != nil {
		t.Fatal(err)
	}
	if assignment != f.users["teacherA"].ID {
		t.Fatal("invalid requests changed the assignment")
	}
}

func TestTeacherReassignmentAfterSubmissionIsAuditedAndPreservesScores(t *testing.T) {
	for _, tc := range []struct {
		name         string
		reason       string
		customReason string
		storedReason string
	}{
		{name: "preset reason", reason: "Staff Transfer", storedReason: "Staff Transfer"},
		{name: "Other reason", reason: "Other", customReason: "Curriculum staffing correction", storedReason: "Other: Curriculum staffing correction"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newOwnershipFixture(t)
			applyTeacherReassignmentMigrations(t, f)
			submitTeacherReassignmentFixtureResult(t, f)

			response := teacherReassignmentRequest(t, f, "subject_teachers", tc.reason, tc.customReason)
			expectOwnershipStatus(t, response, 200)

			var assigned uuid.UUID
			if err := f.db.QueryRow(`SELECT teacher_id FROM teacher_subject_assignments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&assigned); err != nil {
				t.Fatal(err)
			}
			if assigned != f.users["unassigned"].ID {
				t.Fatal("replacement teacher was not assigned")
			}

			var action, reason, oldRecord, newRecord string
			var actor uuid.UUID
			var windowID uuid.UUID
			if err := f.db.QueryRow(`
				SELECT action, actor_id, reason, correction_window_id, old_record::text, new_record::text
				FROM term_configuration_events
				WHERE correction_window_id IS NOT NULL
				ORDER BY id DESC LIMIT 1`).Scan(&action, &actor, &reason, &windowID, &oldRecord, &newRecord); err != nil {
				t.Fatal(err)
			}
			if action != "subject_teachers.replace" || actor != f.users["admin"].ID || reason != tc.storedReason {
				t.Fatalf("wrong audit event: action=%q actor=%s reason=%q", action, actor, reason)
			}
			if !strings.Contains(oldRecord, f.users["teacherA"].ID.String()) || !strings.Contains(newRecord, f.users["unassigned"].ID.String()) {
				t.Fatalf("audit did not preserve before/after assignment: old=%s new=%s", oldRecord, newRecord)
			}
			var windowClosed bool
			if err := f.db.QueryRow(`SELECT closed_at IS NOT NULL FROM teacher_assignment_correction_windows WHERE id=$1`, windowID).Scan(&windowClosed); err != nil || !windowClosed {
				t.Fatalf("correction window was not closed: %v", err)
			}

			var batchStatus string
			var scoreCount int
			var ca, exam float64
			if err := f.db.QueryRow(`SELECT status FROM result_batches WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&batchStatus); err != nil {
				t.Fatal(err)
			}
			if err := f.db.QueryRow(`SELECT count(*), min(ca_score), min(exam_score) FROM results WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&scoreCount, &ca, &exam); err != nil {
				t.Fatal(err)
			}
			if batchStatus != "submitted" || scoreCount != 1 || ca != 30 || exam != 50 {
				t.Fatalf("reassignment changed submitted scores: status=%s count=%d CA=%v exam=%v", batchStatus, scoreCount, ca, exam)
			}
		})
	}
}

func TestClassTeacherReassignmentAfterSubmissionUsesItsOwnAuditScope(t *testing.T) {
	f := newOwnershipFixture(t)
	applyTeacherReassignmentMigrations(t, f)
	submitTeacherReassignmentFixtureResult(t, f)

	expectOwnershipStatus(t, teacherReassignmentRequest(t, f, "class_teachers", "Staff Resignation", ""), 200)

	var assigned uuid.UUID
	if err := f.db.QueryRow(`SELECT teacher_id FROM class_teacher_assignments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"]).Scan(&assigned); err != nil {
		t.Fatal(err)
	}
	if assigned != f.users["unassigned"].ID {
		t.Fatal("Class Teacher was not reassigned")
	}

	var action, reason string
	var windowID uuid.UUID
	if err := f.db.QueryRow(`SELECT action, reason, correction_window_id FROM term_configuration_events WHERE correction_window_id IS NOT NULL ORDER BY id DESC LIMIT 1`).Scan(&action, &reason, &windowID); err != nil {
		t.Fatal(err)
	}
	if action != "class_teachers.replace" || reason != "Staff Resignation" {
		t.Fatalf("unexpected Class Teacher audit event: action=%q reason=%q", action, reason)
	}
	var windowCategory string
	var subjectID any
	if err := f.db.QueryRow(`SELECT category, subject_id FROM teacher_assignment_correction_windows WHERE id=$1`, windowID).Scan(&windowCategory, &subjectID); err != nil {
		t.Fatal(err)
	}
	if windowCategory != "class_teachers" || subjectID != nil {
		t.Fatalf("Class Teacher correction used wrong scope: category=%q subject=%v", windowCategory, subjectID)
	}
}

func TestTeacherReassignmentBlocksSignedApprovedAndPublishedResults(t *testing.T) {
	for _, state := range []string{"class_teacher_signed", "admin_approved", "published"} {
		t.Run(state, func(t *testing.T) {
			f := newOwnershipFixture(t)
			applyTeacherReassignmentMigrations(t, f)
			submitTeacherReassignmentFixtureResult(t, f)

			if state == "published" {
				if _, err := f.db.Exec(`INSERT INTO class_term_publications(class_id,academic_session_id,term_id,published_by) VALUES($1,$2,$3,$4)`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.users["admin"].ID); err != nil {
					t.Fatal(err)
				}
			} else {
				var classTeacherID, adminID, signedAt, approvedAt any
				classTeacherID = f.users["teacherA"].ID
				signedAt = time.Now()
				if state == "admin_approved" {
					adminID = f.users["admin"].ID
					approvedAt = time.Now()
				}
				if _, err := f.db.Exec(`
					INSERT INTO class_result_versions(
						class_id, academic_session_id, term_id, version_number, status,
						compiled_by, class_teacher_signed_by, class_teacher_signed_at,
						admin_approved_by, admin_approved_at
					) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9)`,
					f.ids["classA"], f.ids["sessionA"], f.ids["termA"], state,
					f.users["admin"].ID, classTeacherID, signedAt, adminID, approvedAt,
				); err != nil {
					t.Fatal(err)
				}
			}

			expectOwnershipStatus(t, teacherReassignmentRequest(t, f, "subject_teachers", "Assignment Correction", ""), 409)
			var assigned uuid.UUID
			if err := f.db.QueryRow(`SELECT teacher_id FROM teacher_subject_assignments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&assigned); err != nil {
				t.Fatal(err)
			}
			if assigned != f.users["teacherA"].ID {
				t.Fatal("protected result state changed the teacher assignment")
			}
			var windowCount int
			if err := f.db.QueryRow(`SELECT count(*) FROM teacher_assignment_correction_windows`).Scan(&windowCount); err != nil || windowCount != 0 {
				t.Fatalf("blocked reassignment retained correction window: count=%d err=%v", windowCount, err)
			}
		})
	}
}

func TestTeacherReassignmentRollsBackWhenAuditWriteFails(t *testing.T) {
	f := newOwnershipFixture(t)
	applyTeacherReassignmentMigrations(t, f)
	submitTeacherReassignmentFixtureResult(t, f)
	if _, err := f.db.Exec(`
		CREATE FUNCTION reject_teacher_reassignment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.correction_window_id IS NOT NULL THEN
				RAISE EXCEPTION 'audit storage unavailable';
			END IF;
			RETURN NEW;
		END $$;
		CREATE TRIGGER reject_teacher_reassignment_audit
		BEFORE INSERT ON term_configuration_events
		FOR EACH ROW EXECUTE FUNCTION reject_teacher_reassignment_audit();`); err != nil {
		t.Fatal(err)
	}

	response := teacherReassignmentRequest(t, f, "subject_teachers", "Staff Resignation", "")
	expectOwnershipStatus(t, response, 500)

	var assigned uuid.UUID
	if err := f.db.QueryRow(`SELECT teacher_id FROM teacher_subject_assignments WHERE class_id=$1 AND academic_session_id=$2 AND term_id=$3 AND subject_id=$4`, f.ids["classA"], f.ids["sessionA"], f.ids["termA"], f.ids["math"]).Scan(&assigned); err != nil {
		t.Fatal(err)
	}
	if assigned != f.users["teacherA"].ID {
		t.Fatal("failed audit did not roll back the teacher assignment")
	}
	var windows, reassignmentEvents int
	if err := f.db.QueryRow(`SELECT count(*) FROM teacher_assignment_correction_windows`).Scan(&windows); err != nil {
		t.Fatal(err)
	}
	if err := f.db.QueryRow(`SELECT count(*) FROM term_configuration_events WHERE correction_window_id IS NOT NULL`).Scan(&reassignmentEvents); err != nil {
		t.Fatal(err)
	}
	if windows != 0 || reassignmentEvents != 0 {
		t.Fatalf("failed reassignment left partial history: windows=%d events=%d", windows, reassignmentEvents)
	}
}

func TestTeacherReassignmentRequestBodyIsStrictlyDecoded(t *testing.T) {
	f := newOwnershipFixture(t)
	applyTeacherReassignmentMigrations(t, f)
	path := "/api/v1/admin/classes/" + f.ids["classA"].String() + "/teacher-reassignments"
	body := `{"academic_session_id":"` + f.ids["sessionA"].String() + `","term_id":"` + f.ids["termA"].String() + `","category":"class_teachers","teacher_id":"` + f.users["unassigned"].ID.String() + `","reason_code":"Staff Transfer","custom_reason":"","unexpected":true}`
	expectOwnershipStatus(t, f.call(t, "admin", "POST", path, body), 400)

	var periods, events int
	if err := f.db.QueryRow(`SELECT count(*) FROM teacher_assignment_correction_windows`).Scan(&periods); err != nil {
		t.Fatal(err)
	}
	if err := f.db.QueryRow(`SELECT count(*) FROM term_configuration_events WHERE action LIKE '%replace'`).Scan(&events); err != nil {
		t.Fatal(err)
	}
	if periods != 0 || events != 0 {
		t.Fatalf("invalid request created records: windows=%d events=%d", periods, events)
	}
}
