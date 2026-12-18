package handler

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"net/http"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/alcidheek/school-portal/internal/service"
	"github.com/google/uuid"
)

func studentCSVCell(value string) string {
	trimmed := strings.TrimLeft(value, " \t\r\n")
	if trimmed != "" && strings.ContainsRune("=+-@", rune(trimmed[0])) {
		return "'" + value
	}
	return value
}

func (h *StudentEnrollmentHandler) ExportTeacherStudents(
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
	if r.URL.Query().Has("page") || r.URL.Query().Has("page_size") {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}
	classID, err := uuid.Parse(r.PathValue("class_id"))
	if err != nil || classID == uuid.Nil {
		writeServiceError(w, service.ErrInvalidInput)
		return
	}

	response, err := h.enrollmentService.TeacherStudentExport(
		r.Context(), actor, classID,
		query.SessionID, query.TermID, query.Filter,
	)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	includePhones := response.Class.AssignmentRole ==
		model.TeacherStudentClassTeacher
	header := []string{"Student Name", "Admission No.", "Account Status"}
	if includePhones {
		header = append(header, "Student Phone", "Guardian Phone")
	}

	var output bytes.Buffer
	writer := csv.NewWriter(&output)
	if err := writer.Write(header); err != nil {
		writeServiceError(w, err)
		return
	}
	for _, student := range response.Students {
		status := "Inactive"
		if student.IsActive {
			status = "Active"
		}
		row := []string{student.Name, student.AdmissionNumber, status}
		if includePhones {
			for _, value := range []*string{
				student.Phone, student.GuardianPhone,
			} {
				phone := "Not recorded."
				if value != nil && strings.TrimSpace(*value) != "" {
					phone = *value
				}
				row = append(row, phone)
			}
		}
		for index := range row {
			row[index] = studentCSVCell(row[index])
		}
		if err := writer.Write(row); err != nil {
			writeServiceError(w, err)
			return
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		writeServiceError(w, err)
		return
	}

	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition",
		fmt.Sprintf(`attachment; filename="students-%s.csv"`, classID))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(output.Bytes())
}
