package routes

import (
	"encoding/json"
	"net/http"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestStudentPasswordRoute(t *testing.T) {
	f := newOwnershipFixture(t)
	const path = "/api/v1/me/password"
	const current = "Task4StrongPassword1!"
	const next = "StudentNewPassword2!"

	body := func(old, password, confirmation string) string {
		t.Helper()
		data, err := json.Marshal(map[string]string{
			"current_password": old,
			"new_password":     password,
			"confirm_password": confirmation,
		})
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}

	for _, tc := range []struct {
		name, actor, payload string
		status               int
	}{
		{"unauthenticated", "", body(current, next, next), http.StatusUnauthorized},
		{"wrong current password", "studentA", body("wrong", next, next), http.StatusUnauthorized},
		{"weak password", "studentA", body(current, "weak", "weak"), http.StatusBadRequest},
		{"mismatch", "studentA", body(current, next, "DifferentPassword3!"), http.StatusBadRequest},
		{"unchanged password", "studentA", body(current, current, current), http.StatusBadRequest},
		{"reject supplied identity", "studentA", `{"student_id":"other"}`, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := f.call(t, tc.actor, "PATCH", path, tc.payload)
			expectOwnershipStatus(t, w, tc.status)
		})
	}

	w := f.call(t, "studentA", "PATCH", path, body(current, next, next))
	expectOwnershipStatus(t, w, http.StatusOK)

	for _, tc := range []struct {
		actor, password string
	}{
		{"studentA", next},
		{"studentB", current},
	} {
		var hash string
		err := f.db.QueryRow(
			`SELECT password_hash FROM users WHERE id=$1`,
			f.users[tc.actor].ID,
		).Scan(&hash)
		if err != nil {
			t.Fatal(err)
		}
		if err := bcrypt.CompareHashAndPassword(
			[]byte(hash), []byte(tc.password),
		); err != nil {
			t.Fatalf("%s: unexpected password change result", tc.actor)
		}
	}
}
