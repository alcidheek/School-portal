package routes

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStudentProfileSelfAccess(t *testing.T) {
	f := newOwnershipFixture(t)
	// The shared fixture predates the student profile migration. Apply it only
	// inside the isolated schema created and cleaned up by that fixture.
	migration, err := os.ReadFile(filepath.Join("..", "migrations", "033_student_profiles.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(string(migration)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(`INSERT INTO student_profiles
		(student_id, date_of_birth, gender, home_address, guardian_relationship, guardian_email)
		VALUES ($1, '2012-04-12', 'FEMALE', 'School Road', 'GUARDIAN', 'guardian@example.com')`, f.users["studentA"].ID); err != nil {
		t.Fatal(err)
	}

	expectOwnershipStatus(t, f.call(t, "", "GET", "/api/v1/me", ""), http.StatusUnauthorized)
	w := f.call(t, "studentA", "GET", "/api/v1/me", "")
	expectOwnershipStatus(t, w, http.StatusOK)
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{
		"user_id":   f.users["studentA"].ID.String(),
		"full_name": "studentA", "guardian_name": "Guardian studentA",
		"date_of_birth": "2012-04-12", "gender": "FEMALE",
		"guardian_relationship": "GUARDIAN", "guardian_email": "guardian@example.com",
	} {
		if body[key] != want {
			t.Errorf("%s = %v, want %q", key, body[key], want)
		}
	}
	if strings.Contains(w.Body.String(), "Guardian studentB") {
		t.Fatal("another student's guardian data was exposed")
	}
	if got := w.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Errorf("Cache-Control = %q", got)
	}

	otherID := f.users["studentB"].ID.String()
	adminPath := "/api/v1/admin/users/" + otherID
	expectOwnershipStatus(t, f.call(t, "studentA", "GET", adminPath, ""), http.StatusForbidden)
	expectOwnershipStatus(t, f.call(t, "studentA", "PATCH", adminPath, `{"full_name":"Changed"}`), http.StatusForbidden)
	expectOwnershipStatus(t, f.call(t, "studentA", "PATCH", "/api/v1/me", `{"full_name":"Changed"}`), http.StatusMethodNotAllowed)

	var name string
	if err := f.db.QueryRow(`SELECT full_name FROM users WHERE id=$1`, f.users["studentB"].ID).Scan(&name); err != nil {
		t.Fatal(err)
	}
	if name != "studentB" {
		t.Fatalf("other student's name changed to %q", name)
	}
}
