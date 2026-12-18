package service

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/repository"
	"github.com/google/uuid"
)

func TestResultSignatureArchiveSurvivesProfileChanges(t *testing.T) {
	for _, role := range []model.Role{model.RoleTeacher, model.RoleAdmin} {
		t.Run(string(role), func(t *testing.T) {
			_, db, ctx := userSecurityFixture(t, true)
			// This isolated fixture contains user/account tables only.
			if _, err := db.Exec(
				`ALTER TABLE users ADD COLUMN signature_object_key TEXT`,
			); err != nil {
				t.Fatal(err)
			}
			actor := seedAccount(t, db, "signer@example.com", role, true)
			storage := &mediaStorageFake{objects: make(map[string][]byte)}
			users := repository.NewUserRepository(db)
			media := NewMediaService(storage, nil, users)
			signatures := NewResultSignatureService(storage)

			if err := media.UploadSignature(
				ctx, actor, "original.png", bytes.NewReader(pngFixture(t)),
			); err != nil {
				t.Fatal(err)
			}
			originalKey, err := users.GetSignatureObjectKey(ctx, actor)
			if err != nil || originalKey == nil {
				t.Fatalf("profile signature: %v", err)
			}

			tx, err := repository.NewResultRepository(db).BeginWorkflow(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			snapshot, err := signatures.Capture(
				ctx, tx, actor, uuid.New(), role,
			)
			if err != nil {
				t.Fatal(err)
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
			if snapshot.ObjectKey == nil ||
				*snapshot.ObjectKey == *originalKey ||
				snapshot.SignerName != "Original" {
				t.Fatal("signature was not independently archived")
			}
			archived := append([]byte(nil), storage.objects[*snapshot.ObjectKey]...)

			changed := image.NewRGBA(image.Rect(0, 0, 2, 2))
			changed.SetRGBA(0, 0, color.RGBA{R: 255, A: 255})
			var replacement bytes.Buffer
			if err := png.Encode(&replacement, changed); err != nil {
				t.Fatal(err)
			}
			if err := media.UploadSignature(
				ctx, actor, "replacement.png", &replacement,
			); err != nil {
				t.Fatal(err)
			}
			if _, exists := storage.objects[*originalKey]; exists {
				t.Fatal("old profile object was not cleaned up")
			}
			if err := media.DeleteSignature(ctx, actor); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(storage.objects[*snapshot.ObjectKey], archived) {
				t.Fatal("profile replacement or removal altered the archive")
			}
			if _, err := db.Exec(
				`UPDATE users SET full_name='Renamed' WHERE id=$1`, actor,
			); err != nil {
				t.Fatal(err)
			}
			if snapshot.SignerName != "Original" {
				t.Fatal("captured signer name changed")
			}
		})
	}
}

func TestResultSignatureCapturesNameWithoutImage(t *testing.T) {
	_, db, ctx := userSecurityFixture(t, true)
	if _, err := db.Exec(
		`ALTER TABLE users ADD COLUMN signature_object_key TEXT`,
	); err != nil {
		t.Fatal(err)
	}
	actor := seedAccount(t, db, "teacher@example.com", model.RoleTeacher, true)
	tx, err := repository.NewResultRepository(db).BeginWorkflow(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	snapshot, err := NewResultSignatureService(nil).Capture(
		ctx, tx, actor, uuid.New(), model.RoleTeacher,
	)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.ObjectKey != nil || snapshot.SignerName != "Original" {
		t.Fatal("name-only snapshot was not captured correctly")
	}
}
