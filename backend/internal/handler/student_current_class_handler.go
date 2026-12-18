package handler

import (
	"encoding/json"
	"net/http"

	"github.com/alcidheek/school-portal/internal/service"
)

func (h *StudentEnrollmentHandler) GetStudentCurrentClass(
	w http.ResponseWriter,
	r *http.Request,
) {
	studentID, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}

	current, err := h.enrollmentService.GetStudentCurrentClass(
		r.Context(), studentID,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	json.NewEncoder(w).Encode(current)
}
