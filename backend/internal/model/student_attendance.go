package model

// StudentAttendanceSummary covers all recorded days in the selected term.
type StudentAttendanceSummary struct {
	PresentDays    int      `json:"present_days"`
	AbsentDays     int      `json:"absent_days"`
	AttendanceRate *float64 `json:"attendance_rate"`
}

// StudentAttendancePage contains one page and the complete term summary.
// AttendanceRate is nil when no attendance has been recorded.
type StudentAttendancePage struct {
	Attendance []Attendance             `json:"attendance"`
	Summary    StudentAttendanceSummary `json:"summary"`
	Page       int                      `json:"page"`
	PageSize   int                      `json:"page_size"`
	Total      int                      `json:"total"`
}
