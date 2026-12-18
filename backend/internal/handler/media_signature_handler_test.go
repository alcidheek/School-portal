package handler

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type signatureHTTPFake struct {
	mediaHTTPFake
	filename string
}

func (m *signatureHTTPFake) UploadSignature(
	ctx context.Context, id uuid.UUID, filename string, input io.Reader,
) error {
	m.filename = filename
	return m.UploadProfilePicture(ctx, id, input)
}

func (m *signatureHTTPFake) DownloadSignature(
	ctx context.Context, id uuid.UUID,
) (io.ReadCloser, error) {
	return m.DownloadProfilePicture(ctx, id)
}

func (m *signatureHTTPFake) DeleteSignature(
	ctx context.Context, id uuid.UUID,
) error {
	return m.DeleteProfilePicture(ctx, id)
}

func TestSignatureHTTPUsesAuthenticatedOwner(t *testing.T) {
	for _, role := range []model.Role{model.RoleTeacher, model.RoleAdmin} {
		t.Run(string(role), func(t *testing.T) {
			actor := uuid.New()
			other := uuid.New()
			m := &signatureHTTPFake{}
			m.data = mediaPNG(t)
			h := NewMediaHandler(m)

			for _, action := range []string{"upload", "download", "delete"} {
				r := httptest.NewRequest("GET", "/", nil)
				if action == "upload" {
					r = mediaMultipart(t, mediaPNG(t), "file")
				}
				r.URL.RawQuery = "user_id=" + other.String()
				r = mediaIdentity(r, actor)
				r = r.WithContext(context.WithValue(
					r.Context(), middleware.RoleKey, role,
				))
				w := httptest.NewRecorder()
				want := http.StatusOK
				switch action {
				case "upload":
					h.UploadSignature(w, r)
				case "download":
					h.DownloadSignature(w, r)
				case "delete":
					h.DeleteSignature(w, r)
					want = http.StatusNoContent
				}
				if w.Code != want || m.id != actor {
					t.Fatalf("%s: status=%d owner=%s", action, w.Code, m.id)
				}
			}
			if m.filename != "untrusted.svg" {
				t.Fatal("original filename was not passed to the service")
			}
		})
	}
}

func TestSignatureHTTPRejectsMissingIdentityAndStudents(t *testing.T) {
	m := &signatureHTTPFake{}
	h := NewMediaHandler(m)

	for _, action := range []http.HandlerFunc{
		h.UploadSignature, h.DownloadSignature, h.DeleteSignature,
	} {
		w := httptest.NewRecorder()
		action(w, httptest.NewRequest("GET", "/", nil))
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("missing identity: %d", w.Code)
		}

		r := mediaIdentity(
			httptest.NewRequest("GET", "/", nil), uuid.New(),
		)
		r = r.WithContext(context.WithValue(
			r.Context(), middleware.RoleKey, model.RoleStudent,
		))
		w = httptest.NewRecorder()
		action(w, r)
		if w.Code != http.StatusForbidden {
			t.Fatalf("student access: %d", w.Code)
		}
	}
	if m.calls != 0 {
		t.Fatal("unauthorized request reached the media service")
	}
}
