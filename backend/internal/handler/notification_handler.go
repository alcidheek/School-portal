package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/notification"
	"github.com/google/uuid"
)

// notificationService defines only the operations
// required by the HTTP handler.
type notificationService interface {
	List(
		context.Context,
		uuid.UUID,
		int,
	) ([]model.Notification, error)

	UnreadCount(
		context.Context,
		uuid.UUID,
	) (int64, error)

	MarkRead(
		context.Context,
		uuid.UUID,
		uuid.UUID,
	) error

	MarkAllRead(
		context.Context,
		uuid.UUID,
	) (int64, error)
}

type NotificationHandler struct {
	service notificationService
}

func NewNotificationHandler(
	service notificationService,
) *NotificationHandler {
	return &NotificationHandler{
		service: service,
	}
}

// notificationIdentity obtains the user ID from
// authenticated middleware context.
func notificationIdentity(
	w http.ResponseWriter,
	r *http.Request,
) (uuid.UUID, bool) {
	raw, _ := r.Context().Value(
		middleware.UserIDKey,
	).(string)

	id, err := uuid.Parse(raw)
	if err != nil || id == uuid.Nil {
		httpresponse.Error(
			w,
			"invalid authenticated identity",
			http.StatusUnauthorized,
		)
		return uuid.Nil, false
	}

	return id, true
}

// notificationJSON writes a JSON response.
func notificationJSON(
	w http.ResponseWriter,
	status int,
	value any,
) {
	w.Header().Set(
		"Content-Type",
		"application/json",
	)
	w.WriteHeader(status)

	_ = json.NewEncoder(w).Encode(value)
}

// List retrieves the latest notifications for
// the authenticated teacher.
func (h *NotificationHandler) List(
	w http.ResponseWriter,
	r *http.Request,
) {
	teacherID, ok := notificationIdentity(w, r)
	if !ok {
		return
	}

	limit := 20

	values, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		httpresponse.Error(w, "invalid query", http.StatusBadRequest)
		return
	}
	for name, raw := range values {
		if name != "limit" || len(raw) != 1 {
			httpresponse.Error(w, "unsupported or repeated query parameter", http.StatusBadRequest)
			return
		}
		parsed, err := strconv.Atoi(raw[0])
		if err != nil || parsed < 1 || parsed > 100 {
			httpresponse.Error(
				w,
				"limit must be between 1 and 100",
				http.StatusBadRequest,
			)
			return
		}
		limit = parsed
	}

	items, err := h.service.List(
		r.Context(),
		teacherID,
		limit,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	if items == nil {
		items = []model.Notification{}
	}

	notificationJSON(
		w,
		http.StatusOK,
		map[string]any{
			"notifications": items,
		},
	)
}

// UnreadCount returns the number of unread
// notifications for the authenticated teacher.
func (h *NotificationHandler) UnreadCount(
	w http.ResponseWriter,
	r *http.Request,
) {
	teacherID, ok := notificationIdentity(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "query parameters are not supported", http.StatusBadRequest)
		return
	}

	count, err := h.service.UnreadCount(
		r.Context(),
		teacherID,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	notificationJSON(
		w,
		http.StatusOK,
		map[string]any{
			"unread_count": count,
		},
	)
}

// MarkRead marks one notification as read.
// Ownership is enforced in the repository.
func (h *NotificationHandler) MarkRead(
	w http.ResponseWriter,
	r *http.Request,
) {
	teacherID, ok := notificationIdentity(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "query parameters are not supported", http.StatusBadRequest)
		return
	}

	notificationID, err := uuid.Parse(
		r.PathValue("id"),
	)
	if err != nil || notificationID == uuid.Nil {
		httpresponse.Error(
			w,
			"invalid notification id",
			http.StatusBadRequest,
		)
		return
	}

	err = h.service.MarkRead(
		r.Context(),
		teacherID,
		notificationID,
	)
	if err != nil {
		if errors.Is(err, notification.ErrNotFound) {
			httpresponse.Error(
				w,
				"notification not found",
				http.StatusNotFound,
			)
			return
		}

		writeServiceError(w, err)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// MarkAllRead marks every unread notification
// belonging to the authenticated teacher as read.
func (h *NotificationHandler) MarkAllRead(
	w http.ResponseWriter,
	r *http.Request,
) {
	teacherID, ok := notificationIdentity(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		httpresponse.Error(w, "query parameters are not supported", http.StatusBadRequest)
		return
	}

	updated, err := h.service.MarkAllRead(
		r.Context(),
		teacherID,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	notificationJSON(
		w,
		http.StatusOK,
		map[string]any{
			"updated_count": updated,
		},
	)
}
