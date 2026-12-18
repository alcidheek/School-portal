package routes

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
)

func TestSelectiveCorrectionEndpointAuthorizationAndInput(t *testing.T) {
	f := newOwnershipFixture(t)
	path := "/api/v1/admin/class-results/return"
	body := fmt.Sprintf(`{"version_id":%q,"reason":"Correct scores","subject_ids":[%q]}`, uuid.New(), uuid.New())
	for _, tc := range []struct {
		actor  string
		status int
	}{
		{"", http.StatusUnauthorized},
		{"teacherA", http.StatusForbidden},
		{"unassigned", http.StatusForbidden},
		{"studentA", http.StatusForbidden},
	} {
		t.Run(tc.actor, func(t *testing.T) {
			expectOwnershipStatus(t, f.call(t, tc.actor, "POST", path, body), tc.status)
		})
	}
	for _, invalid := range []string{
		`{"version_id":"bad","reason":"Correct scores","subject_ids":[]}`,
		fmt.Sprintf(`{"version_id":%q,"reason":"Correct scores"}`, uuid.New()),
		fmt.Sprintf(`{"version_id":%q,"reason":"Correct scores","subject_ids":null}`, uuid.New()),
		fmt.Sprintf(`{"version_id":%q,"reason":"Correct scores","subject_ids":["bad"]}`, uuid.New()),
		fmt.Sprintf(`{"version_id":%q,"reason":"Correct scores","subject_ids":[]}`, uuid.New()),
	} {
		expectOwnershipStatus(t, f.call(t, "admin", "POST", path, invalid), http.StatusBadRequest)
	}
}
