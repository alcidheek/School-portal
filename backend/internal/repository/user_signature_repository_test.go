package repository

import (
	"context"
	"errors"
	"testing"
)

func TestUserSignatureReferenceLifecycle(t *testing.T) {
	f := timetableSeed(t)
	repo := NewUserRepository(f.db)
	ctx := context.Background()

	current, err := repo.GetSignatureObjectKey(ctx, f.teacher)
	if err != nil || current != nil {
		t.Fatalf("initial signature: %v, %v", current, err)
	}

	first := "profile-signatures/" + f.teacher.String() + "/first"
	second := "profile-signatures/" + f.teacher.String() + "/second"

	if err := repo.ReplaceSignatureObjectKey(
		ctx, f.teacher, nil, &first,
	); err != nil {
		t.Fatal(err)
	}

	current, err = repo.GetSignatureObjectKey(ctx, f.teacher)
	if err != nil || current == nil || *current != first {
		t.Fatalf("saved signature: %v, %v", current, err)
	}

	if err := repo.ReplaceSignatureObjectKey(
		ctx, f.teacher, nil, &second,
	); !errors.Is(err, ErrMediaObjectConflict) {
		t.Fatalf("stale update: %v", err)
	}

	if err := repo.ReplaceSignatureObjectKey(
		ctx, f.teacher, &first, &second,
	); err != nil {
		t.Fatal(err)
	}

	other, err := repo.GetSignatureObjectKey(ctx, f.otherTeacher)
	if err != nil || other != nil {
		t.Fatalf("other teacher changed: %v, %v", other, err)
	}

	if err := repo.ReplaceSignatureObjectKey(
		ctx, f.teacher, &second, nil,
	); err != nil {
		t.Fatal(err)
	}

	current, err = repo.GetSignatureObjectKey(ctx, f.teacher)
	if err != nil || current != nil {
		t.Fatalf("removed signature: %v, %v", current, err)
	}
}

func TestInactiveUserCannotReplaceSignatureReference(t *testing.T) {
	f := timetableSeed(t)
	repo := NewUserRepository(f.db)
	ctx := context.Background()

	if _, err := f.db.Exec(
		`UPDATE users SET is_active=false WHERE id=$1`, f.teacher,
	); err != nil {
		t.Fatal(err)
	}

	key := "profile-signatures/" + f.teacher.String() + "/signature"
	if err := repo.ReplaceSignatureObjectKey(
		ctx, f.teacher, nil, &key,
	); !errors.Is(err, ErrMediaObjectConflict) {
		t.Fatalf("inactive signature update: %v", err)
	}
}
