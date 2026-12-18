package handler

import (
	"log"
	"net/http"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

func (h *ResultHandler) TermConfiguration(w http.ResponseWriter, r *http.Request) {
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	p, err := resultQuery(r)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	var change *model.TermConfigurationChange
	if r.Method != "GET" {
		change = &model.TermConfigurationChange{}
		if httpresponse.DecodeStrict(w, r, change) != nil {
			httpresponse.Error(w, "invalid request body", 400)
			return
		}
		p = change.ResultPeriod
	}
	if raw := r.PathValue("class_id"); raw != "" {
		p.ClassID, err = uuid.Parse(raw)
		if err != nil {
			writeServiceError(w, service.ErrInvalidInput)
			return
		}
		if change != nil {
			change.ResultPeriod = p
		}
	}
	v, err := h.resultService.TermConfiguration(r.Context(), actor, p, change)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	resultJSON(w, v)
}

func (h *ResultHandler) ReassignTermTeacher(w http.ResponseWriter, r *http.Request) {
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	log.Printf("teacher reassignment request received: actor=%s method=%s path=%s", actor, r.Method, r.URL.Path)

	classID, err := uuid.Parse(r.PathValue("class_id"))
	if err != nil {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}

	var req struct {
		AcademicSessionID uuid.UUID `json:"academic_session_id"`
		TermID            uuid.UUID `json:"term_id"`
		SubjectID         uuid.UUID `json:"subject_id"`
		Category          string    `json:"category"`
		TeacherID         uuid.UUID `json:"teacher_id"`
		ReasonCode        string    `json:"reason_code"`
		CustomReason      string    `json:"custom_reason"`
	}
	if httpresponse.DecodeStrict(w, r, &req) != nil {
		httpresponse.Error(w, "invalid request body", 400)
		return
	}

	p := model.ResultPeriod{
		ClassID:           classID,
		AcademicSessionID: req.AcademicSessionID,
		TermID:            req.TermID,
		SubjectID:         req.SubjectID,
	}
	result, err := h.resultService.ReassignTermTeacher(
		r.Context(), actor, p, req.Category, req.TeacherID,
		req.ReasonCode, req.CustomReason,
	)
	if err != nil {
		log.Printf("teacher reassignment failed: actor=%s class_id=%s session_id=%s term_id=%s subject_id=%s category=%q teacher_id=%s error=%v",
			actor, p.ClassID, p.AcademicSessionID, p.TermID, p.SubjectID, req.Category, req.TeacherID, err)
		writeServiceError(w, err)
		return
	}
	resultJSON(w, result)
}

func (h *ResultHandler) InitializeTerm(w http.ResponseWriter, r *http.Request) {
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	var req model.TermInitialization
	if httpresponse.DecodeStrict(w, r, &req) != nil {
		httpresponse.Error(w, "invalid request body", 400)
		return
	}
	copied, err := h.resultService.InitializeTerm(r.Context(), actor, req)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	resultJSON(w, map[string]any{"copied": copied})
}

// Compatibility creation routes use the same audited transaction as the new UI.
func (h *ResultHandler) EnrollTermStudent(w http.ResponseWriter, r *http.Request) {
	var req EnrollStudentRequest
	if httpresponse.DecodeStrict(w, r, &req) != nil {
		httpresponse.Error(w, "invalid request body", 400)
		return
	}
	h.createTermRelationship(w, r, model.TermConfigurationChange{ResultPeriod: model.ResultPeriod{ClassID: req.ClassID, AcademicSessionID: req.AcademicSessionID, TermID: req.TermID}, Category: "enrollment", Operation: "add", StudentID: req.StudentID})
}
func (h *ResultHandler) AssignTermClassTeacher(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AssignClassTeacherRequest
		ReasonCode   string `json:"reason_code"`
		CustomReason string `json:"custom_reason"`
	}
	if httpresponse.DecodeStrict(w, r, &req) != nil {
		httpresponse.Error(w, "invalid request body", 400)
		return
	}
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	p := model.ResultPeriod{
		ClassID:           req.ClassID,
		AcademicSessionID: req.AcademicSessionID,
		TermID:            req.TermID,
	}
	configuration, err := h.resultService.TermConfiguration(r.Context(), actor, p, nil)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	if configuration.ClassTeacher != nil {
		if configuration.ClassTeacher.ID == req.TeacherID {
			resultJSON(w, configuration)
			return
		}
		updated, updateErr := h.resultService.ReassignTermTeacher(
			r.Context(), actor, p, "class_teachers", req.TeacherID,
			req.ReasonCode, req.CustomReason,
		)
		if updateErr != nil {
			writeServiceError(w, updateErr)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		resultJSON(w, updated)
		return
	}

	change := &model.TermConfigurationChange{
		ResultPeriod: p,
		Category:     "class_teachers",
		Operation:    "add",
		TeacherID:    req.TeacherID,
	}
	var updated *model.TermConfiguration
	if configuration.Locked {
		updated, err = h.resultService.TermConfigurationWithReason(
			r.Context(), actor, p, change, req.ReasonCode, req.CustomReason,
		)
	} else {
		updated, err = h.resultService.TermConfiguration(r.Context(), actor, p, change)
	}
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	resultJSON(w, updated)
}
func (h *ResultHandler) AssignTermSubjectTeacher(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AssignSubjectTeacherRequest
		ReasonCode   string `json:"reason_code"`
		CustomReason string `json:"custom_reason"`
	}
	if httpresponse.DecodeStrict(w, r, &req) != nil {
		httpresponse.Error(w, "invalid request body", 400)
		return
	}
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	p := model.ResultPeriod{
		ClassID:           req.ClassID,
		AcademicSessionID: req.AcademicSessionID,
		TermID:            req.TermID,
		SubjectID:         req.SubjectID,
	}
	configuration, err := h.resultService.TermConfiguration(r.Context(), actor, p, nil)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	for _, assignment := range configuration.SubjectTeachers {
		if assignment.SubjectID == p.SubjectID {
			if assignment.Teacher.ID == req.TeacherID {
				resultJSON(w, configuration)
				return
			}
			updated, updateErr := h.resultService.ReassignTermTeacher(
				r.Context(), actor, p, "subject_teachers", req.TeacherID,
				req.ReasonCode, req.CustomReason,
			)
			if updateErr != nil {
				writeServiceError(w, updateErr)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			resultJSON(w, updated)
			return
		}
	}

	change := &model.TermConfigurationChange{
		ResultPeriod: p,
		Category:     "subject_teachers",
		Operation:    "add",
		TeacherID:    req.TeacherID,
	}
	var updated *model.TermConfiguration
	if configuration.Locked {
		updated, err = h.resultService.TermConfigurationWithReason(
			r.Context(), actor, p, change, req.ReasonCode, req.CustomReason,
		)
	} else {
		updated, err = h.resultService.TermConfiguration(r.Context(), actor, p, change)
	}
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	resultJSON(w, updated)
}
func (h *ResultHandler) createTermRelationship(w http.ResponseWriter, r *http.Request, c model.TermConfigurationChange) {
	actor, ok := resultActor(w, r)
	if !ok {
		return
	}
	v, err := h.resultService.TermConfiguration(r.Context(), actor, c.ResultPeriod, &c)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	resultJSON(w, v)
}
