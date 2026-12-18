package handler

import (
	"context"
	"io"
	"net/http"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type SignatureMediaOperations interface {
	UploadSignature(context.Context, uuid.UUID, string, io.Reader) error
	DownloadSignature(context.Context, uuid.UUID) (io.ReadCloser, error)
	DeleteSignature(context.Context, uuid.UUID) error
}

// Routes must verify the token and live account before invoking these handlers.
func (h *MediaHandler) signatureActor(
	w http.ResponseWriter,
	r *http.Request,
) (uuid.UUID, SignatureMediaOperations, bool) {
	id, ok := authenticatedUserID(w, r)
	if !ok {
		return uuid.Nil, nil, false
	}
	role, ok := r.Context().Value(middleware.RoleKey).(model.Role)
	if !ok || (role != model.RoleTeacher && role != model.RoleAdmin) {
		httpresponse.Error(w, "Staff access is required", http.StatusForbidden)
		return uuid.Nil, nil, false
	}
	media, ok := h.media.(SignatureMediaOperations)
	if !ok {
		httpresponse.Error(w, "Signature service unavailable",
			http.StatusInternalServerError)
		return uuid.Nil, nil, false
	}
	return id, media, true
}

func (h *MediaHandler) UploadSignature(
	w http.ResponseWriter,
	r *http.Request,
) {
	id, media, ok := h.signatureActor(w, r)
	if !ok {
		return
	}
	h.uploadFile(w, r, func(input io.Reader, filename string) error {
		return media.UploadSignature(r.Context(), id, filename, input)
	}, "/api/v1/users/me/signature")
}

func (h *MediaHandler) DownloadSignature(
	w http.ResponseWriter,
	r *http.Request,
) {
	id, media, ok := h.signatureActor(w, r)
	if !ok {
		return
	}
	h.download(w, r, func() (io.ReadCloser, error) {
		return media.DownloadSignature(r.Context(), id)
	})
}

func (h *MediaHandler) DeleteSignature(
	w http.ResponseWriter,
	r *http.Request,
) {
	id, media, ok := h.signatureActor(w, r)
	if !ok {
		return
	}
	if err := media.DeleteSignature(r.Context(), id); err != nil {
		writeMediaError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusNoContent)
}
