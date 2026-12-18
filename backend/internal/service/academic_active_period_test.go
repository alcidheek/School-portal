package service

import (
	"github.com/google/uuid"
	"testing"
)

func TestActivePeriodMatchesLifecycleRestoration(t *testing.T) {
	s, db, ctx := academicServiceFixture(t)
	session, term, err := s.ActivePeriod(ctx)
	if err != nil || session != uuid.Nil || term != uuid.Nil {
		t.Fatalf("empty: %s %s %v", session, term, err)
	}
	a := createAcademic(t, s, ctx, "period A", true)
	second, err := s.SwitchTerm(ctx, a.ID, "SECOND_TERM", "2026-05-01", "2026-08-01")
	if err != nil {
		t.Fatal(err)
	}
	b := createAcademic(t, s, ctx, "period B", true)
	session, term, err = s.ActivePeriod(ctx)
	if err != nil || session != b.ID || term == second.ID {
		t.Fatalf("switch: %s %s %v", session, term, err)
	}
	if err := s.Activate(ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	session, term, err = s.ActivePeriod(ctx)
	if err != nil || session != a.ID || term != second.ID {
		t.Fatalf("restoration: %s %s %v", session, term, err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE terms SET is_active=false WHERE id=$1`, second.ID); err != nil {
		t.Fatal(err)
	}
	session, term, err = s.ActivePeriod(ctx)
	if err != nil || session != uuid.Nil || term != uuid.Nil {
		t.Fatalf("remembered term must not become active during a read: %s %s %v", session, term, err)
	}
}
