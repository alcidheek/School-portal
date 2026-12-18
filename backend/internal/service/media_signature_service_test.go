package service

import (
	"bytes"
	"context"
	"errors"
	"image"
	"io"
	"strings"
	"testing"

	"github.com/google/uuid"
)

type signatureRepoFake struct {
	mediaRepoFake
}

func (r *signatureRepoFake) GetSignatureObjectKey(
	ctx context.Context, id uuid.UUID,
) (*string, error) {
	return r.GetProfilePictureObjectKey(ctx, id)
}

func (r *signatureRepoFake) ReplaceSignatureObjectKey(
	ctx context.Context, id uuid.UUID, old, next *string,
) error {
	return r.ReplaceProfilePictureObjectKey(ctx, id, old, next)
}

func TestSignatureMediaLifecycle(t *testing.T) {
	ctx := context.Background()
	id := uuid.New()
	repo := &signatureRepoFake{}
	storage := &mediaStorageFake{objects: make(map[string][]byte)}
	s := NewMediaService(storage, repo, repo)
	data := pngFixture(t)

	if err := s.UploadSignature(
		ctx, id, "signature.PNG", bytes.NewReader(data),
	); err != nil {
		t.Fatal(err)
	}
	first := *repo.key
	if !strings.HasPrefix(first, "profile-signatures/"+id.String()+"/") {
		t.Fatalf("unexpected owner prefix: %s", first)
	}

	reader, err := s.DownloadSignature(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := io.ReadAll(reader)
	reader.Close()
	if err != nil {
		t.Fatal(err)
	}
	img, format, err := image.Decode(bytes.NewReader(preview))
	if err != nil || format != "png" {
		t.Fatalf("invalid preview: %s, %v", format, err)
	}
	if _, _, _, alpha := img.At(0, 0).RGBA(); alpha != 0 {
		t.Fatal("transparent signature background was lost")
	}

	if err := s.UploadSignature(
		ctx, id, "replacement.png", bytes.NewReader(data),
	); err != nil {
		t.Fatal(err)
	}
	if *repo.key == first {
		t.Fatal("replacement reused the old object key")
	}
	if _, exists := storage.objects[first]; exists {
		t.Fatal("old profile signature was not removed")
	}

	if err := s.DeleteSignature(ctx, id); err != nil {
		t.Fatal(err)
	}
	if repo.key != nil || len(storage.objects) != 0 {
		t.Fatal("signature removal left current media")
	}
	if _, err := s.DownloadSignature(ctx, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("removed signature preview: %v", err)
	}
}

func TestSignatureMediaRejectsInvalidUploads(t *testing.T) {
	repo := &signatureRepoFake{}
	storage := &mediaStorageFake{objects: make(map[string][]byte)}
	s := NewMediaService(storage, repo, repo)

	for _, tc := range []struct {
		name string
		data []byte
	}{
		{"signature.jpg", pngFixture(t)},
		{"signature.png", []byte("not an image")},
		{"signature.png", nil},
		{"signature.png", make([]byte, MaxMediaBytes+1)},
	} {
		err := s.UploadSignature(
			context.Background(), uuid.New(), tc.name,
			bytes.NewReader(tc.data),
		)
		if !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("%s: expected invalid input, got %v", tc.name, err)
		}
	}
	if repo.key != nil || len(storage.objects) != 0 {
		t.Fatal("invalid upload changed stored media")
	}
}
