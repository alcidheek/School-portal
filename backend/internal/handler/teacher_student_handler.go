package handler

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"

	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type teacherStudentQuery struct {
	SessionID uuid.UUID
	TermID    uuid.UUID
	Filter    service.TeacherStudentRosterFilter
}

func parseTeacherStudentQuery(
	r *http.Request,
	allowRosterFilters bool,
) (teacherStudentQuery, error) {
	var query teacherStudentQuery
	values, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return query, service.ErrInvalidInput
	}

	allowed := map[string]bool{
		"academic_session_id": true,
		"term_id":             true,
	}
	if allowRosterFilters {
		for _, name := range []string{"search", "status", "page", "page_size"} {
			allowed[name] = true
		}
	}
	for name, entries := range values {
		if !allowed[name] || len(entries) != 1 {
			return query, service.ErrInvalidInput
		}
	}

	query.SessionID, err = uuid.Parse(values.Get("academic_session_id"))
	if err != nil || query.SessionID == uuid.Nil {
		return query, service.ErrInvalidInput
	}
	query.TermID, err = uuid.Parse(values.Get("term_id"))
	if err != nil || query.TermID == uuid.Nil {
		return query, service.ErrInvalidInput
	}

	query.Filter.Search = values.Get("search")
	query.Filter.Status = values.Get("status")
	if values.Has("page") {
		query.Filter.Page, err = strconv.Atoi(values.Get("page"))
		if err != nil || query.Filter.Page < 1 {
			return query, service.ErrInvalidInput
		}
	}
	if values.Has("page_size") {
		query.Filter.PageSize, err = strconv.Atoi(values.Get("page_size"))
		if err != nil || query.Filter.PageSize < 1 ||
			query.Filter.PageSize > 100 {
			return query, service.ErrInvalidInput
		}
	}
	return query, nil
}

func (h *StudentEnrollmentHandler) GetTeacherStudentClasses(
	w http.ResponseWriter,
	r *http.Request,
) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	query, err := parseTeacherStudentQuery(r, false)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	response, err := h.enrollmentService.TeacherStudentClasses(
		r.Context(), actor, query.SessionID, query.TermID,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	json.NewEncoder(w).Encode(response)
}

func (h *StudentEnrollmentHandler) GetTeacherStudentRoster(
	w http.ResponseWriter,
	r *http.Request,
) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	query, err := parseTeacherStudentQuery(r, true)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	classID, err := uuid.Parse(r.PathValue("class_id"))
	if err != nil || classID == uuid.Nil {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}

	response, err := h.enrollmentService.TeacherStudentRoster(
		r.Context(), actor, classID,
		query.SessionID, query.TermID, query.Filter,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	json.NewEncoder(w).Encode(response)
}
