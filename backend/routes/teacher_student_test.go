package routes

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

func TestTeacherStudentRosterPrivacyAndAccess(t *testing.T) {
	f := newOwnershipFixture(t)
	for _, update := range []struct {
		query string
		id    any
	}{
		{
			`UPDATE academic_sessions SET is_active=true WHERE id=$1`,
			f.ids["sessionA"],
		},
		{
			`UPDATE terms SET is_active=true WHERE id=$1`,
			f.ids["termA"],
		},
	} {
		if _, err := f.db.Exec(update.query, update.id); err != nil {
			t.Fatal(err)
		}
	}

	query := fmt.Sprintf(
		"?academic_session_id=%s&term_id=%s",
		f.ids["sessionA"], f.ids["termA"],
	)
	classPath := "/api/v1/teacher/my-students/classes"
	rosterPath := fmt.Sprintf(
		"%s/%s/students%s", classPath, f.ids["classA"], query,
	)

	// Teacher A holds both roles; Class Teacher permissions take precedence.
	w := f.call(t, "teacherA", "GET", classPath+query, "")
	expectOwnershipStatus(t, w, http.StatusOK)
	var classes model.TeacherStudentClassesResponse
	if err := json.Unmarshal(w.Body.Bytes(), &classes); err != nil {
		t.Fatal(err)
	}
	if len(classes.Classes) != 1 ||
		classes.Classes[0].AssignmentRole != model.TeacherStudentClassTeacher ||
		classes.Classes[0].StudentCount != 1 {
		t.Fatalf("incorrect combined assignments: %+v", classes.Classes)
	}

	for _, tc := range []struct {
		actor    string
		canPhone bool
	}{
		{"teacherA", true},
		{"teacherB", false},
	} {
		w := f.call(t, tc.actor, "GET", rosterPath, "")
		expectOwnershipStatus(t, w, http.StatusOK)
		if w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("student response may be cached")
		}

		var response struct {
			Students []map[string]json.RawMessage `json:"students"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if len(response.Students) != 1 {
			t.Fatal("incorrect class roster")
		}
		student := response.Students[0]
		for _, field := range []string{"phone", "guardian_phone"} {
			value, exists := student[field]
			if exists != tc.canPhone {
				t.Fatalf("%s: unexpected visibility for %s", tc.actor, field)
			}
			if tc.canPhone {
				var actual string
				if err := json.Unmarshal(value, &actual); err != nil {
					t.Fatal(err)
				}
				expected := f.users["studentA"].Phone
				if field == "guardian_phone" {
					expected = *f.users["studentA"].GuardianPhone
				}
				if actual != expected {
					t.Fatalf("%s did not match recorded value", field)
				}
			}
		}
		for _, field := range []string{
			"email", "guardian_name", "password_hash", "token_version",
		} {
			if _, exists := student[field]; exists {
				t.Fatalf("unnecessary student field exposed: %s", field)
			}
		}
	}

	for _, tc := range []struct {
		actor  string
		status int
	}{
		{"", http.StatusUnauthorized},
		{"studentA", http.StatusForbidden},
		{"admin", http.StatusForbidden},
		{"inactive", http.StatusForbidden},
		{"unassigned", http.StatusForbidden},
	} {
		expectOwnershipStatus(
			t, f.call(t, tc.actor, "GET", rosterPath, ""), tc.status,
		)
	}
}

func TestTeacherStudentExportPrivacyAndFilters(t *testing.T) {
	f := newOwnershipFixture(t)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE academic_sessions SET is_active=true WHERE id=$1`,
		f.ids["sessionA"])
	exec(`UPDATE terms SET is_active=true WHERE id=$1`, f.ids["termA"])

	// This fixture uses older migrations. Seed additional enrollments without
	// invoking its unrelated configuration guards.
	exec(`INSERT INTO users(id,full_name,email,password_hash,role,is_active)
		SELECT gen_random_uuid(), 'Export Student ' || n,
		       'export' || n || '@test.invalid', 'unused', 'STUDENT', true
		FROM generate_series(1,101) n`)
	exec(`ALTER TABLE student_enrollments DISABLE TRIGGER USER`)
	exec(`INSERT INTO student_enrollments
		(student_id,class_id,academic_session_id,term_id)
		SELECT id,$1,$2,$3 FROM users WHERE email LIKE 'export%@test.invalid'`,
		f.ids["classA"], f.ids["sessionA"], f.ids["termA"])
	exec(`ALTER TABLE student_enrollments ENABLE TRIGGER USER`)

	path := fmt.Sprintf(
		"/api/v1/teacher/my-students/classes/%s/students/export"+
			"?academic_session_id=%s&term_id=%s",
		f.ids["classA"], f.ids["sessionA"], f.ids["termA"],
	)
	for _, tc := range []struct {
		actor   string
		columns int
	}{
		{"teacherA", 5},
		{"teacherB", 3},
	} {
		w := f.call(t, tc.actor, "GET", path, "")
		if w.Code != http.StatusOK {
			t.Fatalf("export failed: %d %s", w.Code, w.Body)
		}
		if w.Header().Get("Content-Type") != "text/csv; charset=utf-8" ||
			w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("incorrect export headers")
		}
		rows, err := csv.NewReader(strings.NewReader(w.Body.String())).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 103 || len(rows[0]) != tc.columns {
			t.Fatalf("export omitted matching students or has wrong columns: %d", len(rows))
		}
		for _, row := range rows {
			if len(row) != tc.columns {
				t.Fatal("inconsistent export columns")
			}
		}
		if tc.actor == "teacherB" {
			for _, value := range []string{
				"Student Phone", "Guardian Phone",
				f.users["studentA"].Phone,
				*f.users["studentA"].GuardianPhone,
			} {
				if strings.Contains(w.Body.String(), value) {
					t.Fatal("subject-only export exposed phone information")
				}
			}
		} else {
			for _, value := range []string{
				"Student Phone", "Guardian Phone", "Not recorded.",
				f.users["studentA"].Phone,
				*f.users["studentA"].GuardianPhone,
			} {
				if !strings.Contains(w.Body.String(), value) {
					t.Fatal("Class Teacher export omitted authorized information")
				}
			}
		}
	}

	w := f.call(t, "teacherA", "GET",
		path+"&search=Export%20Student%20100&status=active", "")
	if w.Code != http.StatusOK {
		t.Fatalf("filtered export failed: %s", w.Body)
	}
	rows, err := csv.NewReader(strings.NewReader(w.Body.String())).ReadAll()
	if err != nil || len(rows) != 2 {
		t.Fatalf("export filters were not applied: %v", err)
	}

	expectOwnershipStatus(t,
		f.call(t, "unassigned", "GET", path, ""), http.StatusForbidden)
	expectOwnershipStatus(t,
		f.call(t, "teacherA", "GET", path+"&page=1", ""),
		http.StatusBadRequest)
}

func TestTeacherStudentRosterFiltersAndReassignment(t *testing.T) {
	f := newOwnershipFixture(t)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE academic_sessions SET is_active=true WHERE id=$1`,
		f.ids["sessionA"])
	exec(`UPDATE terms SET is_active=true WHERE id=$1`, f.ids["termA"])

	// Put both existing fixture students in the selected class.
	exec(`UPDATE student_enrollments SET class_id=$1
		WHERE student_id=$2 AND academic_session_id=$3 AND term_id=$4`,
		f.ids["classA"], f.users["studentB"].ID,
		f.ids["sessionA"], f.ids["termA"])
	exec(`UPDATE users SET is_active=false, admission_number='BP-002'
		WHERE id=$1`, f.users["studentB"].ID)

	path := fmt.Sprintf(
		"/api/v1/teacher/my-students/classes/%s/students"+
			"?academic_session_id=%s&term_id=%s",
		f.ids["classA"], f.ids["sessionA"], f.ids["termA"],
	)
	get := func(actor, filters string) model.TeacherStudentRosterResponse {
		t.Helper()
		w := f.call(t, actor, "GET", path+filters, "")
		expectOwnershipStatus(t, w, http.StatusOK)
		var response model.TeacherStudentRosterResponse
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response
	}

	for _, tc := range []struct {
		filters string
		wantID  uuid.UUID
	}{
		{"&search=STUDENTA", f.users["studentA"].ID},
		{"&search=bp-002", f.users["studentB"].ID},
		{"&status=active", f.users["studentA"].ID},
		{"&status=inactive&search=student", f.users["studentB"].ID},
	} {
		response := get("teacherA", tc.filters)
		if response.Total != 1 || len(response.Students) != 1 ||
			response.Students[0].ID != tc.wantID ||
			response.Class.StudentCount != 2 {
			t.Fatalf("incorrect filtered roster: %+v", response)
		}
	}

	first := get("teacherA", "&page_size=1&page=1")
	second := get("teacherA", "&page_size=1&page=2")
	if first.Total != 2 || second.Total != 2 ||
		len(first.Students) != 1 || len(second.Students) != 1 ||
		first.Students[0].ID == second.Students[0].ID {
		t.Fatal("pagination omitted or repeated a student")
	}
	empty := get("teacherA", "&search=does-not-exist&page=99")
	if empty.Total != 0 || len(empty.Students) != 0 || empty.Page != 1 {
		t.Fatal("empty pagination was not normalized")
	}

	for _, filters := range []string{
		"&status=unknown", "&page=0", "&page_size=101",
		"&teacher_id=" + f.users["teacherA"].ID.String(),
		"&role=CLASS_TEACHER", "&page=1&page=2",
	} {
		expectOwnershipStatus(t,
			f.call(t, "teacherA", "GET", path+filters, ""),
			http.StatusBadRequest)
	}

	// Teacher A retains a subject assignment after losing the Class Teacher role.
	exec(`UPDATE class_teacher_assignments SET teacher_id=$1
		WHERE class_id=$2 AND academic_session_id=$3 AND term_id=$4`,
		f.users["unassigned"].ID, f.ids["classA"],
		f.ids["sessionA"], f.ids["termA"])

	oldTeacher := get("teacherA", "")
	newTeacher := get("unassigned", "")
	for _, student := range oldTeacher.Students {
		if student.Phone != nil || student.GuardianPhone != nil {
			t.Fatal("former Class Teacher retained phone access")
		}
	}
	for _, student := range newTeacher.Students {
		if student.Phone == nil || student.GuardianPhone == nil {
			t.Fatal("new Class Teacher did not receive authorized phone fields")
		}
	}

	exec(`UPDATE terms SET is_active=false WHERE id=$1`, f.ids["termA"])
	expectOwnershipStatus(t,
		f.call(t, "teacherA", "GET", path, ""), http.StatusBadRequest)
}
