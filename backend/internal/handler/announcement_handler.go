package handler

import (
	"context"
	"net/http"
	"net/url"
	"strconv"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type announcementService interface {
	CreateDraft(context.Context, uuid.UUID, *model.Announcement) error
	ListForManagement(context.Context, uuid.UUID) ([]model.Announcement, error)
	ListForStudent(context.Context, uuid.UUID) ([]model.StudentAnnouncement, error)
	ListForStudentPage(context.Context, uuid.UUID, model.StudentAnnouncementFilter) (*model.StudentAnnouncementPage, error)
	UpdateDraft(context.Context, uuid.UUID, *model.Announcement) error
	Publish(context.Context, uuid.UUID, uuid.UUID) error
	SoftDelete(context.Context, uuid.UUID, uuid.UUID) error
}

type AnnouncementHandler struct {
	service announcementService
}

func NewAnnouncementHandler(service announcementService) *AnnouncementHandler {
	return &AnnouncementHandler{service: service}
}

type announcementRequest struct {
	Title    string                     `json:"title"`
	Message  string                     `json:"message"`
	Audience model.AnnouncementAudience `json:"audience"`
	ClassIDs []uuid.UUID                `json:"class_ids"`
}

func (h *AnnouncementHandler) ListForStudent(w http.ResponseWriter, r *http.Request) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		values, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(values) == 0 {
			httpresponse.Error(w, "invalid announcement query", http.StatusBadRequest)
			return
		}
		filter := model.StudentAnnouncementFilter{
			Status: "all", Page: 1, PageSize: 5,
		}
		for name, raw := range values {
			if len(raw) != 1 {
				httpresponse.Error(w, "repeated announcement filter", http.StatusBadRequest)
				return
			}
			switch name {
			case "status":
				if raw[0] != "all" && raw[0] != "unread" && raw[0] != "read" {
					httpresponse.Error(w, "invalid announcement status", http.StatusBadRequest)
					return
				}
				filter.Status = raw[0]
			case "search":
				filter.Search = raw[0]
			case "page", "page_size":
				number, err := strconv.Atoi(raw[0])
				maximum := 1000000
				if name == "page_size" {
					maximum = 100
				}
				if err != nil || number < 1 || number > maximum {
					httpresponse.Error(w, "invalid announcement pagination", http.StatusBadRequest)
					return
				}
				if name == "page" {
					filter.Page = number
				} else {
					filter.PageSize = number
				}
			default:
				httpresponse.Error(w, "unsupported announcement filter", http.StatusBadRequest)
				return
			}
		}
		page, err := h.service.ListForStudentPage(r.Context(), actor, filter)
		if err != nil {
			writeServiceError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		resultJSON(w, page)
		return
	}
	announcements, err := h.service.ListForStudent(r.Context(), actor)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	resultJSON(w, map[string]any{"announcements": announcements})
}

func (h *AnnouncementHandler) List(w http.ResponseWriter, r *http.Request) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	announcements, err := h.service.ListForManagement(r.Context(), actor)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	resultJSON(w, map[string]any{"announcements": announcements})
}

func (h *AnnouncementHandler) CreateDraft(w http.ResponseWriter, r *http.Request) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	var req announcementRequest
	if err := httpresponse.DecodeStrict(w, r, &req); err != nil {
		httpresponse.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	announcement := &model.Announcement{
		Title: req.Title, Message: req.Message, Audience: req.Audience, ClassIDs: req.ClassIDs,
	}
	if err := h.service.CreateDraft(r.Context(), actor, announcement); err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	resultJSON(w, announcement)
}

func (h *AnnouncementHandler) UpdateDraft(w http.ResponseWriter, r *http.Request) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil || id == uuid.Nil {
		httpresponse.Error(w, "invalid announcement id", http.StatusBadRequest)
		return
	}
	var req announcementRequest
	if err := httpresponse.DecodeStrict(w, r, &req); err != nil {
		httpresponse.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	announcement := &model.Announcement{
		ID: id, Title: req.Title, Message: req.Message,
		Audience: req.Audience, ClassIDs: req.ClassIDs,
	}
	if err := h.service.UpdateDraft(r.Context(), actor, announcement); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *AnnouncementHandler) Publish(w http.ResponseWriter, r *http.Request) {
	pathID := r.PathValue("id")
	id, parseErr := uuid.Parse(pathID)
	if parseErr != nil {
		id = uuid.Nil
	}
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	if parseErr != nil || id == uuid.Nil {
		httpresponse.Error(w, "invalid announcement id", http.StatusBadRequest)
		return
	}
	if err := h.service.Publish(r.Context(), actor, id); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *AnnouncementHandler) SoftDelete(w http.ResponseWriter, r *http.Request) {
	actor, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil || id == uuid.Nil {
		httpresponse.Error(w, "invalid announcement id", http.StatusBadRequest)
		return
	}
	if err := h.service.SoftDelete(r.Context(), actor, id); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
