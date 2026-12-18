package handler

import (
	"encoding/json"
	"net/http"

	"github.com/alcidheek/school-portal/internal/model"
)

func (h *UserHandler) Me(w http.ResponseWriter, r *http.Request) {

	userID, ok := authenticatedUserID(w, r)
	if !ok {
		return
	}
	user, err := h.userService.CurrentUser(r.Context(), userID)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	response := map[string]interface{}{
		"user_id":         userID,
		"full_name":       user.FullName,
		"email":           user.Email,
		"phone":           user.Phone,
		"role":            user.Role,
		"employee_number": user.EmployeeNumber,
		"is_active":       user.IsActive,
		"created_at":      user.CreatedAt,
		"updated_at":      user.UpdatedAt,
	}

	if user.Role == model.RoleStudent {
		profile, err := h.userService.GetStudentProfile(r.Context(), userID, userID)
		if err != nil {
			writeServiceError(w, err)
			return
		}
		response["admission_number"] = user.AdmissionNumber
		response["guardian_name"] = user.GuardianName
		response["guardian_phone"] = user.GuardianPhone
		response["date_of_birth"] = profile.DateOfBirth
		response["gender"] = profile.Gender
		response["home_address"] = profile.HomeAddress
		response["guardian_relationship"] = profile.GuardianRelationship
		response["guardian_email"] = profile.GuardianEmail
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	json.NewEncoder(w).Encode(response)
}

func (h *UserHandler) AdminTest(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("welcome admin"))
}
