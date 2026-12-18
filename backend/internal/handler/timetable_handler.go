package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

type timetableService interface {
	Create(context.Context, uuid.UUID, service.TimetableInput) (*model.TimetableEntry, error)
	GetByID(context.Context, uuid.UUID, uuid.UUID) (*model.TimetableEntryDetails, error)
	List(context.Context, uuid.UUID, model.TimetableFilter) ([]model.TimetableEntryDetails, error)
	Update(context.Context, uuid.UUID, uuid.UUID, service.TimetablePatch) (*model.TimetableEntry, error)
	Delete(context.Context, uuid.UUID, uuid.UUID) error
	TeacherWeek(context.Context, uuid.UUID) ([]model.TimetableEntryDetails, error)
	TeacherToday(context.Context, uuid.UUID) ([]model.TimetableEntryDetails, error)
	StudentWeek(context.Context, uuid.UUID) ([]model.TimetableEntryDetails, error)
	StudentToday(context.Context, uuid.UUID) ([]model.TimetableEntryDetails, error)
}

type TimetableHandler struct{ service timetableService }

func NewTimetableHandler(s timetableService) *TimetableHandler {
	return &TimetableHandler{service: s}
}

func timetableIdentity(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	raw, _ := r.Context().Value(middleware.UserIDKey).(string)
	id, err := uuid.Parse(raw)
	if err != nil || id == uuid.Nil {
		httpresponse.Error(w, "invalid authenticated identity", http.StatusUnauthorized)
		return uuid.Nil, false
	}
	return id, true
}

func timetableEntryID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil || id == uuid.Nil {
		httpresponse.Error(w, "invalid timetable entry id", http.StatusBadRequest)
		return uuid.Nil, false
	}
	return id, true
}

func timetableResponse(w http.ResponseWriter, value any, err error, status int) {
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func timetableListResponse(w http.ResponseWriter, entries []model.TimetableEntryDetails, err error) {
	if entries == nil {
		entries = []model.TimetableEntryDetails{}
	}
	timetableResponse(w, map[string]any{"timetable": entries}, err, http.StatusOK)
}

func (h *TimetableHandler) Create(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	var input service.TimetableInput
	if err := httpresponse.DecodeStrict(w, r, &input); err != nil {
		httpresponse.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	entry, err := h.service.Create(r.Context(), actor, input)
	timetableResponse(w, entry, err, http.StatusCreated)
}

func (h *TimetableHandler) GetByID(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	id, ok := timetableEntryID(w, r)
	if !ok {
		return
	}
	entry, err := h.service.GetByID(r.Context(), actor, id)
	timetableResponse(w, entry, err, http.StatusOK)
}

func (h *TimetableHandler) Update(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	id, ok := timetableEntryID(w, r)
	if !ok {
		return
	}
	var patch service.TimetablePatch
	if err := httpresponse.DecodeStrict(w, r, &patch); err != nil {
		httpresponse.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	entry, err := h.service.Update(r.Context(), actor, id, patch)
	timetableResponse(w, entry, err, http.StatusOK)
}

func (h *TimetableHandler) Delete(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	id, ok := timetableEntryID(w, r)
	if !ok {
		return
	}
	if err := h.service.Delete(r.Context(), actor, id); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Admin filters are deliberately limited to the supported academic period and
// class selectors. Repeated, empty, malformed and unsupported filters fail closed.
func timetableAdminFilter(r *http.Request) (model.TimetableFilter, error) {
	var filter model.TimetableFilter
	// ParseQuery reports malformed query escapes instead of silently dropping them.
	values, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return filter, fmt.Errorf("%w: malformed timetable filters", service.ErrInvalidInput)
	}
	fields := map[string]*uuid.UUID{
		"academic_session_id": &filter.AcademicSessionID,
		"term_id":             &filter.TermID,
		"class_id":            &filter.ClassID,
	}
	for name, raw := range values {
		target, supported := fields[name]
		if !supported || len(raw) != 1 {
			return filter, fmt.Errorf("%w: unsupported or repeated timetable filter", service.ErrInvalidInput)
		}
		id, err := uuid.Parse(raw[0])
		if err != nil || id == uuid.Nil {
			return filter, fmt.Errorf("%w: %s must be a valid UUID", service.ErrInvalidInput, name)
		}
		*target = id
	}
	return filter, nil
}

func (h *TimetableHandler) List(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	filter, err := timetableAdminFilter(r)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	entries, err := h.service.List(r.Context(), actor, filter)
	timetableListResponse(w, entries, err)
}

func (h *TimetableHandler) StudentWeek(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "student timetable does not accept query filters", http.StatusBadRequest)
		return
	}
	entries, err := h.service.StudentWeek(r.Context(), actor)
	timetableListResponse(w, entries, err)
}

func (h *TimetableHandler) StudentToday(w http.ResponseWriter, r *http.Request) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "student timetable does not accept query filters", http.StatusBadRequest)
		return
	}
	entries, err := h.service.StudentToday(r.Context(), actor)
	timetableListResponse(w, entries, err)
}

func (h *TimetableHandler) TeacherWeek(w http.ResponseWriter, r *http.Request) {
	h.teacherSchedule(w, r, false)
}

func (h *TimetableHandler) TeacherToday(w http.ResponseWriter, r *http.Request) {
	h.teacherSchedule(w, r, true)
}

func (h *TimetableHandler) teacherSchedule(w http.ResponseWriter, r *http.Request, today bool) {
	actor, ok := timetableIdentity(w, r)
	if !ok {
		return
	}
	// Teacher identity and the current academic period come exclusively from
	// authentication and lifecycle state, without client-supplied selectors.
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "teacher timetable does not accept query filters", http.StatusBadRequest)
		return
	}
	var entries []model.TimetableEntryDetails
	var err error
	if today {
		entries, err = h.service.TeacherToday(r.Context(), actor)
	} else {
		entries, err = h.service.TeacherWeek(r.Context(), actor)
	}
	timetableListResponse(w, entries, err)
}
