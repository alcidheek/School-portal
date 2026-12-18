package handler

import (
	"net/http"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/service"
)

func (h *UserHandler) UpdateTeacherProfile(
	w http.ResponseWriter,
	r *http.Request,
) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}

	var req service.UpdateOwnProfileRequest
	if err := httpresponse.DecodeStrict(w, r, &req); err != nil {
		httpresponse.Error(w, "Only full_name and phone are accepted",
			http.StatusBadRequest)
		return
	}
	if err := h.userService.UpdateOwnProfile(
		r.Context(), actor, req,
	); err != nil {
		writeServiceError(w, err)
		return
	}

	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusNoContent)
}
