package handler

import (
	"io"
	"net/http"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

func resultSignatureRole(value string) (model.Role, error) {
	switch value {
	case "class-teacher":
		return model.RoleTeacher, nil
	case "administrator":
		return model.RoleAdmin, nil
	default:
		return "", service.ErrInvalidInput
	}
}

func (h *ResultHandler) DownloadClassResultSignature(
	w http.ResponseWriter,
	r *http.Request,
) {
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	versionID, err := uuid.Parse(r.PathValue("version_id"))
	if err != nil || versionID == uuid.Nil {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}
	role, err := resultSignatureRole(r.PathValue("signer"))
	if err != nil {
		writeServiceError(w, err)
		return
	}

	// Reuse private/no-store image streaming and content-type validation.
	(&MediaHandler{}).download(w, r, func() (io.ReadCloser, error) {
		return h.resultService.DownloadClassResultSignature(
			r.Context(), actor, versionID, role,
		)
	})
}

func (h *ResultHandler) DownloadPublishedResultSignature(
	w http.ResponseWriter,
	r *http.Request,
) {
	student, ok := resultActor(w, r)
	if !ok {
		return
	}
	period, err := resultQuery(r)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	role, err := resultSignatureRole(r.PathValue("signer"))
	if err != nil {
		writeServiceError(w, err)
		return
	}

	var classIDs []uuid.UUID
	if period.ClassID != uuid.Nil {
		classIDs = append(classIDs, period.ClassID)
	}
	(&MediaHandler{}).download(w, r, func() (io.ReadCloser, error) {
		return h.resultService.DownloadPublishedResultSignature(
			r.Context(), student, period.AcademicSessionID,
			period.TermID, role, classIDs...,
		)
	})
}
