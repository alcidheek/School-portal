package routes

import (
	"net/http"

	"github.com/alcidheek/school-portal/internal/handler"
	"github.com/alcidheek/school-portal/internal/httpresponse"
	"github.com/alcidheek/school-portal/internal/middleware"
	"github.com/alcidheek/school-portal/internal/model"
)

type AuthenticationRateLimiters struct {
	Login, ForgotPassword, ResetPassword *middleware.RateLimiter
}

func NewAuthenticationRateLimiters() *AuthenticationRateLimiters {
	return &AuthenticationRateLimiters{
		Login:          middleware.NewRateLimiter(5, 5.0/60.0),
		ForgotPassword: middleware.NewRateLimiter(3, 3.0/60.0),
		ResetPassword:  middleware.NewRateLimiter(5, 5.0/60.0),
	}
}

func SetupRoutes(
	userHandler *handler.UserHandler,
	academicSessionHandler *handler.AcademicSessionHandler,
	classHandler *handler.ClassHandler,
	subjectHandler *handler.SubjectHandler,
	studentEnrollmentHandler *handler.StudentEnrollmentHandler,
	teacherAssignmentHandler *handler.TeacherAssignmentHandler,
	resultHandler *handler.ResultHandler,
	attendanceHandler *handler.AttendanceHandler,
	schoolProfileHandler *handler.SchoolProfileHandler,
	jwtSecret string,
	configuredLimiters ...*AuthenticationRateLimiters,
) http.Handler {
	return SetupRoutesWithMedia(userHandler, academicSessionHandler, classHandler,
		subjectHandler, studentEnrollmentHandler, teacherAssignmentHandler,
		resultHandler, attendanceHandler, schoolProfileHandler, nil, jwtSecret, configuredLimiters...)
}

// SetupRoutesWithMedia preserves SetupRoutes for existing callers while enabling
// media endpoints through the same JWT, active-account and role guards.
func SetupRoutesWithMedia(
	userHandler *handler.UserHandler,
	academicSessionHandler *handler.AcademicSessionHandler,
	classHandler *handler.ClassHandler,
	subjectHandler *handler.SubjectHandler,
	studentEnrollmentHandler *handler.StudentEnrollmentHandler,
	teacherAssignmentHandler *handler.TeacherAssignmentHandler,
	resultHandler *handler.ResultHandler,
	attendanceHandler *handler.AttendanceHandler,
	schoolProfileHandler *handler.SchoolProfileHandler,
	mediaHandler *handler.MediaHandler,

	jwtSecret string,
	configuredLimiters ...*AuthenticationRateLimiters,
) http.Handler {
	return SetupRoutesWithTimetable(userHandler, academicSessionHandler, classHandler,
		subjectHandler, studentEnrollmentHandler, teacherAssignmentHandler,
		resultHandler, attendanceHandler, schoolProfileHandler, mediaHandler, nil,
		jwtSecret, configuredLimiters...)
}

// SetupRoutesWithTimetable adds timetable endpoints while preserving the existing
// SetupRoutes and SetupRoutesWithMedia signatures for current callers.
func SetupRoutesWithTimetable(
	userHandler *handler.UserHandler,
	academicSessionHandler *handler.AcademicSessionHandler,
	classHandler *handler.ClassHandler,
	subjectHandler *handler.SubjectHandler,
	studentEnrollmentHandler *handler.StudentEnrollmentHandler,
	teacherAssignmentHandler *handler.TeacherAssignmentHandler,
	resultHandler *handler.ResultHandler,
	attendanceHandler *handler.AttendanceHandler,
	schoolProfileHandler *handler.SchoolProfileHandler,
	mediaHandler *handler.MediaHandler,
	timetableHandler *handler.TimetableHandler,
	jwtSecret string,
	configuredLimiters ...*AuthenticationRateLimiters,
) http.Handler {
	return SetupRoutesWithNotifications(userHandler, academicSessionHandler, classHandler, subjectHandler, studentEnrollmentHandler, teacherAssignmentHandler, resultHandler, attendanceHandler, schoolProfileHandler, mediaHandler, timetableHandler, nil, jwtSecret, configuredLimiters...)
}

// SetupRoutesWithNotifications preserves all existing route setup signatures.
func SetupRoutesWithNotifications(
	userHandler *handler.UserHandler,
	academicSessionHandler *handler.AcademicSessionHandler,
	classHandler *handler.ClassHandler,
	subjectHandler *handler.SubjectHandler,
	studentEnrollmentHandler *handler.StudentEnrollmentHandler,
	teacherAssignmentHandler *handler.TeacherAssignmentHandler,
	resultHandler *handler.ResultHandler,
	attendanceHandler *handler.AttendanceHandler,
	schoolProfileHandler *handler.SchoolProfileHandler,
	mediaHandler *handler.MediaHandler,
	timetableHandler *handler.TimetableHandler,
	notificationHandler *handler.NotificationHandler,
	jwtSecret string,
	configuredLimiters ...*AuthenticationRateLimiters,
) http.Handler {
	return SetupRoutesWithAnnouncements(
		userHandler, academicSessionHandler, classHandler, subjectHandler,
		studentEnrollmentHandler, teacherAssignmentHandler, resultHandler,
		attendanceHandler, schoolProfileHandler, mediaHandler, timetableHandler,
		notificationHandler, nil, jwtSecret, configuredLimiters...,
	)
}

// SetupRoutesWithAnnouncements adds announcement routes while preserving all
// existing route setup signatures.
func SetupRoutesWithAnnouncements(
	userHandler *handler.UserHandler,
	academicSessionHandler *handler.AcademicSessionHandler,
	classHandler *handler.ClassHandler,
	subjectHandler *handler.SubjectHandler,
	studentEnrollmentHandler *handler.StudentEnrollmentHandler,
	teacherAssignmentHandler *handler.TeacherAssignmentHandler,
	resultHandler *handler.ResultHandler,
	attendanceHandler *handler.AttendanceHandler,
	schoolProfileHandler *handler.SchoolProfileHandler,
	mediaHandler *handler.MediaHandler,
	timetableHandler *handler.TimetableHandler,
	notificationHandler *handler.NotificationHandler,
	announcementHandler *handler.AnnouncementHandler,
	jwtSecret string,
	configuredLimiters ...*AuthenticationRateLimiters,
) http.Handler {

	mux := http.NewServeMux()

	// Authentication rate limiters.
	var limiters *AuthenticationRateLimiters
	if len(configuredLimiters) > 0 {
		limiters = configuredLimiters[0]
	}
	if limiters == nil {
		limiters = NewAuthenticationRateLimiters()
	}
	loginLimiter := limiters.Login
	forgotPasswordLimiter := limiters.ForgotPassword
	resetPasswordLimiter := limiters.ResetPassword

	authenticate := func(next http.Handler) http.Handler {
		return middleware.AuthMiddleware(jwtSecret)(userHandler.RequireActiveAccount(next))
	}
	if timetableHandler != nil {
		for _, route := range []struct {
			pattern string
			role    model.Role
			handle  http.HandlerFunc
		}{
			{"POST /api/v1/admin/timetable", model.RoleAdmin, timetableHandler.Create},
			{"GET /api/v1/admin/timetable", model.RoleAdmin, timetableHandler.List},
			{"GET /api/v1/admin/timetable/{id}", model.RoleAdmin, timetableHandler.GetByID},
			{"PATCH /api/v1/admin/timetable/{id}", model.RoleAdmin, timetableHandler.Update},
			{"DELETE /api/v1/admin/timetable/{id}", model.RoleAdmin, timetableHandler.Delete},
			{"GET /api/v1/teacher/timetable/today", model.RoleTeacher, timetableHandler.TeacherToday},
			{"GET /api/v1/teacher/timetable", model.RoleTeacher, timetableHandler.TeacherWeek},
			{"GET /api/v1/student/timetable", model.RoleStudent, timetableHandler.StudentWeek},
			{"GET /api/v1/student/timetable/today", model.RoleStudent, timetableHandler.StudentToday},
		} {
			mux.Handle(route.pattern, authenticate(middleware.RequireRole(route.role)(route.handle)))
		}
	}
	if notificationHandler != nil {
		for _, route := range []struct {
			pattern string
			handle  http.HandlerFunc
		}{
			{"GET /api/v1/teacher/notifications", notificationHandler.List},
			{"GET /api/v1/teacher/notifications/unread-count", notificationHandler.UnreadCount},
			{"PATCH /api/v1/teacher/notifications/{id}/read", notificationHandler.MarkRead},
			{"PATCH /api/v1/teacher/notifications/read-all", notificationHandler.MarkAllRead},
		} {
			mux.Handle(route.pattern, authenticate(middleware.RequireRole(model.RoleTeacher)(route.handle)))
		}
		for _, route := range []struct {
			pattern string
			handle  http.HandlerFunc
		}{
			{"GET /api/v1/student/notifications", notificationHandler.List},
			{"GET /api/v1/student/notifications/unread-count", notificationHandler.UnreadCount},
			{"PATCH /api/v1/student/notifications/{id}/read", notificationHandler.MarkRead},
			{"PATCH /api/v1/student/notifications/read-all", notificationHandler.MarkAllRead},
		} {
			mux.Handle(route.pattern, authenticate(middleware.RequireRole(model.RoleStudent)(route.handle)))
		}
	}
	if announcementHandler != nil {
		for _, route := range []struct {
			pattern string
			role    model.Role
			handle  http.HandlerFunc
		}{
			{"GET /api/v1/admin/announcements", model.RoleAdmin, announcementHandler.List},
			{"POST /api/v1/admin/announcements", model.RoleAdmin, announcementHandler.CreateDraft},
			{"PATCH /api/v1/admin/announcements/{id}", model.RoleAdmin, announcementHandler.UpdateDraft},
			{"POST /api/v1/admin/announcements/{id}/publish", model.RoleAdmin, announcementHandler.Publish},
			{"DELETE /api/v1/admin/announcements/{id}", model.RoleAdmin, announcementHandler.SoftDelete},
			{"GET /api/v1/teacher/announcements", model.RoleTeacher, announcementHandler.List},
			{"GET /api/v1/student/announcements", model.RoleStudent, announcementHandler.ListForStudent},
			{"POST /api/v1/teacher/announcements", model.RoleTeacher, announcementHandler.CreateDraft},
			{"PATCH /api/v1/teacher/announcements/{id}", model.RoleTeacher, announcementHandler.UpdateDraft},
			{"POST /api/v1/teacher/announcements/{id}/publish", model.RoleTeacher, announcementHandler.Publish},
			{"DELETE /api/v1/teacher/announcements/{id}", model.RoleTeacher, announcementHandler.SoftDelete},
		} {
			mux.Handle(route.pattern, authenticate(middleware.RequireRole(route.role)(route.handle)))
		}
	}
	if mediaHandler != nil {
		mux.Handle("PUT /api/v1/admin/school-profile/logo", authenticate(middleware.RequireRole(model.RoleAdmin)(http.HandlerFunc(mediaHandler.UploadSchoolLogo))))
		mux.Handle("DELETE /api/v1/admin/school-profile/logo", authenticate(middleware.RequireRole(model.RoleAdmin)(http.HandlerFunc(mediaHandler.DeleteSchoolLogo))))
		mux.Handle("GET /api/v1/school-profile/logo", authenticate(http.HandlerFunc(mediaHandler.DownloadSchoolLogo)))
		mux.Handle("PUT /api/v1/users/me/profile-picture", authenticate(http.HandlerFunc(mediaHandler.UploadProfilePicture)))
		mux.Handle("GET /api/v1/users/me/profile-picture", authenticate(http.HandlerFunc(mediaHandler.DownloadProfilePicture)))
		mux.Handle("DELETE /api/v1/users/me/profile-picture", authenticate(http.HandlerFunc(mediaHandler.DeleteProfilePicture)))
		for _, route := range []struct {
			pattern string
			handler http.HandlerFunc
		}{
			{"PUT /api/v1/users/me/signature", mediaHandler.UploadSignature},
			{"GET /api/v1/users/me/signature", mediaHandler.DownloadSignature},
			{"DELETE /api/v1/users/me/signature", mediaHandler.DeleteSignature},
		} {
			mux.Handle(route.pattern, authenticate(
				middleware.RequireRole(model.RoleTeacher, model.RoleAdmin)(
					route.handler,
				),
			))
		}
	}

	// User routes
	mux.Handle(
		"POST /auth/register",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.RegisterUser),
			),
		),
	)

	// Authentication routes.
	// Login.
	mux.Handle(
		"POST /auth/login",
		loginLimiter.Middleware(
			http.HandlerFunc(userHandler.Login),
		),
	)
	// Logout — keep existing JWT protection.
	mux.Handle(
		"POST /auth/logout",
		middleware.AuthMiddleware(jwtSecret)(
			http.HandlerFunc(userHandler.Logout),
		),
	)
	// Forgot password.
	mux.Handle(
		"POST /auth/forgot-password",
		forgotPasswordLimiter.Middleware(
			http.HandlerFunc(userHandler.ForgotPassword),
		),
	)
	// Reset password.
	mux.Handle(
		"POST /auth/reset-password",
		resetPasswordLimiter.Middleware(
			http.HandlerFunc(userHandler.ResetPassword),
		),
	)

	// authorization routes
	mux.Handle(
		"GET /api/v1/me",
		authenticate(
			http.HandlerFunc(userHandler.Me)),
	)
	mux.Handle(
		"PATCH /api/v1/teacher/profile",
		authenticate(
			middleware.RequireRole(model.RoleTeacher)(
				http.HandlerFunc(userHandler.UpdateTeacherProfile),
			),
		),
	)

	mux.Handle(
		"PATCH /api/v1/me/email",
		authenticate(middleware.RequireRole(model.RoleAdmin)(
			http.HandlerFunc(userHandler.ChangeEmail),
		)),
	)
	mux.Handle(
		"PATCH /api/v1/me/password",
		authenticate(middleware.RequireRole(model.RoleAdmin, model.RoleTeacher, model.RoleStudent)(
			http.HandlerFunc(userHandler.ChangePassword),
		)),
	)

	//rbac admin role
	mux.Handle(
		"GET /api/v1/admin/test",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.AdminTest))),
	)

	// List users route
	mux.Handle(
		"GET /api/v1/admin/users",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.ListUsers))),
	)

	// Get user by ID route
	mux.Handle(
		"GET /api/v1/admin/users/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.GetUserByID))),
	)

	// Update user route
	mux.Handle(
		"PATCH /api/v1/admin/users/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.UpdateUser))),
	)
	mux.Handle(
		"DELETE /api/v1/admin/users/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(userHandler.DeleteUser))),
	)

	// Academic session routes
	mux.Handle(
		"POST /api/v1/admin/academic-sessions",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.Create))),
	)

	// School Profile Settings
	// Authenticated users can read the profile for branded documents;
	// only administrators can update it.
	mux.Handle(
		"GET /api/v1/school-profile",
		authenticate(http.HandlerFunc(schoolProfileHandler.Get)),
	)
	for _, route := range []struct {
		pattern string
		handle  http.HandlerFunc
	}{
		{
			pattern: "GET /api/v1/admin/school-profile",
			handle:  schoolProfileHandler.Get,
		},
		{
			pattern: "PUT /api/v1/admin/school-profile",
			handle:  schoolProfileHandler.Update,
		},
	} {
		mux.Handle(
			route.pattern,
			authenticate(
				middleware.RequireRole(model.RoleAdmin)(
					route.handle,
				),
			),
		)
	}

	// Delete an unused, inactive academic session.
	mux.Handle(
		"DELETE /api/v1/admin/academic-sessions/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.Delete),
			),
		),
	)

	// Make an existing academic session the active session.
	mux.Handle(
		"PATCH /api/v1/admin/academic-sessions/{id}/activate",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.Activate),
			),
		),
	)

	// Get all academic sessions.
	mux.Handle(
		"GET /api/v1/admin/academic-sessions",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.List),
			),
		),
	)

	// Get existing terms for an academic session.
	mux.Handle(
		"GET /api/v1/admin/academic-sessions/{id}/terms",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.ListTerms),
			),
		),
	)

	// Get the active term for an academic session.
	mux.Handle(
		"GET /api/v1/admin/academic-sessions/{id}/active-term",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(
					academicSessionHandler.GetActiveTerm,
				),
			),
		),
	)

	// Switch to another term within an existing academic session.
	mux.Handle(
		"PATCH /api/v1/admin/academic-sessions/{id}/term",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(academicSessionHandler.SwitchTerm),
			),
		),
	)

	// Create a new school class.
	mux.Handle(
		"POST /api/v1/admin/classes",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(classHandler.Create),
			),
		),
	)

	// Get all available school classes.
	mux.Handle(
		"GET /api/v1/admin/classes",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(classHandler.GetAll),
			),
		),
	)

	// Update the name and level of an existing school class.
	mux.Handle(
		"PATCH /api/v1/admin/classes/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(classHandler.Update),
			),
		),
	)

	// Delete a school class only when no academic records reference it.
	mux.Handle(
		"DELETE /api/v1/admin/classes/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(classHandler.Delete),
			),
		),
	)

	// Create a reusable school subject.
	mux.Handle(
		"POST /api/v1/admin/subjects",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(subjectHandler.Create),
			),
		),
	)

	// Get all available school subjects.
	mux.Handle(
		"GET /api/v1/admin/subjects",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(subjectHandler.GetAll),
			),
		),
	)

	// Update the name of an existing school subject.
	mux.Handle(
		"PATCH /api/v1/admin/subjects/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(subjectHandler.Update),
			),
		),
	)

	// Delete a school subject only when no academic records reference it.
	mux.Handle(
		"DELETE /api/v1/admin/subjects/{id}",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(subjectHandler.Delete),
			),
		),
	)

	// Enroll a student in a class for an academic session.
	mux.Handle(
		"POST /api/v1/admin/student-enrollments",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(resultHandler.EnrollTermStudent),
			),
		),
	)

	// Get students in a class for an academic session.
	mux.Handle(
		"GET /api/v1/admin/classes/{class_id}/students",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(studentEnrollmentHandler.GetStudentsByClass),
			),
		),
	)

	// Get a student's enrollment for an academic session.
	mux.Handle(
		"GET /api/v1/admin/students/{student_id}/enrollment",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(studentEnrollmentHandler.GetStudentEnrollment),
			),
		),
	)

	// Assign a teacher as the class teacher for a session.
	mux.Handle(
		"POST /api/v1/admin/class-teacher-assignments",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(resultHandler.AssignTermClassTeacher),
			),
		),
	)

	// Assign a teacher to teach a subject in a class for a session.
	mux.Handle(
		"POST /api/v1/admin/teacher-subject-assignments",
		authenticate(
			middleware.RequireRole(model.RoleAdmin)(
				http.HandlerFunc(resultHandler.AssignTermSubjectTeacher),
			),
		),
	)

	// Get the class teacher for a class and session.
	mux.Handle(
		"GET /api/v1/admin/classes/{class_id}/class-teacher",
		authenticate(
			middleware.RequireRole(model.RoleAdmin, model.RoleTeacher, model.RoleStudent)(
				http.HandlerFunc(teacherAssignmentHandler.GetClassTeacher),
			),
		),
	)

	// Get all subjects and classes assigned to a teacher in a session.
	mux.Handle(
		"GET /api/v1/admin/teachers/{teacher_id}/subject-assignments",
		authenticate(
			middleware.RequireRole(model.RoleAdmin, model.RoleTeacher)(
				http.HandlerFunc(teacherAssignmentHandler.GetTeacherSubjectAssignments),
			),
		),
	)

	for _, route := range []struct {
		pattern string
		role    model.Role
		handle  http.HandlerFunc
	}{
		{"GET /api/v1/admin/classes/{class_id}/subjects", model.RoleAdmin, resultHandler.Offerings},
		{"GET /api/v1/admin/classes/{class_id}/term-configuration", model.RoleAdmin, resultHandler.TermConfiguration},
		{"PATCH /api/v1/admin/classes/{class_id}/term-configuration", model.RoleAdmin, resultHandler.TermConfiguration},
		{"POST /api/v1/admin/classes/{class_id}/teacher-reassignments", model.RoleAdmin, resultHandler.ReassignTermTeacher},
		{"POST /api/v1/admin/term-initializations", model.RoleAdmin, resultHandler.InitializeTerm},
		{"PUT /api/v1/admin/student-promotions/decisions", model.RoleAdmin, resultHandler.SavePromotionDecisions},
		{"GET /api/v1/admin/student-promotions/decisions", model.RoleAdmin, resultHandler.ListPromotionDecisions},
		{"DELETE /api/v1/admin/student-promotions/decisions/{decision_id}", model.RoleAdmin, resultHandler.DeletePromotionDecision},
		{"POST /api/v1/admin/student-promotions/finalize", model.RoleAdmin, resultHandler.FinalizePromotions},
		{"GET /api/v1/admin/result-options", model.RoleAdmin, resultHandler.Options},
		{"GET /api/v1/teacher/result-options", model.RoleTeacher, resultHandler.Options},
		{"GET /api/v1/student/result-options", model.RoleStudent, resultHandler.Options},
		{"POST /api/v1/admin/classes/{class_id}/subjects", model.RoleAdmin, resultHandler.Offerings},
		{"DELETE /api/v1/admin/classes/{class_id}/subjects/{subject_id}", model.RoleAdmin, resultHandler.Offerings},
		{"PATCH /api/v1/teacher/results/{result_id}", model.RoleTeacher, resultHandler.EditDraft},
		{"GET /api/v1/teacher/result-batches", model.RoleTeacher, resultHandler.Review},
		{"POST /api/v1/teacher/result-batches/submit", model.RoleTeacher, resultHandler.TransitionBatch},
		{"POST /api/v1/teacher/class-results/compile", model.RoleTeacher, resultHandler.CompileClassResult},
		{"GET /api/v1/teacher/class-results/progress", model.RoleTeacher, resultHandler.ReviewClassSubmissionProgress},
		{"GET /api/v1/teacher/class-results/latest", model.RoleTeacher, resultHandler.ReviewLatestClassResult},
		{"GET /api/v1/teacher/class-results/{version_id}", model.RoleTeacher, resultHandler.ReviewClassResult},
		{"GET /api/v1/teacher/class-results/{version_id}/signatures/{signer}",
			model.RoleTeacher, resultHandler.DownloadClassResultSignature},
		{"POST /api/v1/teacher/class-results/remarks", model.RoleTeacher, resultHandler.SaveClassResultRemarks},
		{"POST /api/v1/teacher/class-results/sign", model.RoleTeacher, resultHandler.SignClassResult},
		{"GET /api/v1/admin/result-batches", model.RoleAdmin, resultHandler.Review},
		{"POST /api/v1/admin/result-batches/approve", model.RoleAdmin, resultHandler.TransitionBatch},
		{"POST /api/v1/admin/result-batches/reject", model.RoleAdmin, resultHandler.TransitionBatch},
		{"POST /api/v1/admin/class-results/remarks", model.RoleAdmin, resultHandler.SaveClassResultRemarks},
		{"GET /api/v1/admin/class-results/latest", model.RoleAdmin, resultHandler.ReviewLatestClassResult},
		{"GET /api/v1/admin/class-results/{version_id}", model.RoleAdmin, resultHandler.ReviewClassResult},
		{"GET /api/v1/admin/class-results/{version_id}/signatures/{signer}",
			model.RoleAdmin, resultHandler.DownloadClassResultSignature},
		{"GET /api/v1/student/report-card/signatures/{signer}",
			model.RoleStudent, resultHandler.DownloadPublishedResultSignature},
		{"POST /api/v1/admin/class-results/approve", model.RoleAdmin, resultHandler.ApproveClassResult},
		{"POST /api/v1/admin/class-results/return", model.RoleAdmin, resultHandler.ReturnClassResult},
		{"POST /api/v1/admin/result-publications", model.RoleAdmin, resultHandler.Publish},
	} {
		mux.Handle(route.pattern, authenticate(middleware.RequireRole(route.role)(route.handle)))
	}
	// Allow an assigned teacher to record a student's draft result.
	mux.Handle(
		"POST /api/v1/teacher/results",
		authenticate(
			middleware.RequireRole(model.RoleTeacher)(
				http.HandlerFunc(resultHandler.Create),
			),
		),
	)

	// Allow a teacher to view results for their assigned class and subject.
	mux.Handle(
		"GET /api/v1/teacher/results",
		authenticate(
			middleware.RequireRole(model.RoleTeacher)(
				http.HandlerFunc(resultHandler.GetTeacherResults),
			),
		),
	)
	mux.Handle(
		"GET /api/v1/teacher/academic-period",
		authenticate(
			middleware.RequireRole(model.RoleTeacher)(
				http.HandlerFunc(academicSessionHandler.GetTeacherActivePeriod),
			),
		),
	)
	mux.Handle(
		"GET /api/v1/student/academic-period",
		authenticate(
			middleware.RequireRole(model.RoleStudent)(
				http.HandlerFunc(academicSessionHandler.GetTeacherActivePeriod),
			),
		),
	)
	mux.Handle(
		"GET /api/v1/student/current-class",
		authenticate(
			middleware.RequireRole(model.RoleStudent)(
				http.HandlerFunc(studentEnrollmentHandler.GetStudentCurrentClass),
			),
		),
	)

	// Allow a logged-in student to view only their own results.
	mux.Handle(
		"GET /api/v1/student/results",
		authenticate(
			middleware.RequireRole(model.RoleStudent)(
				http.HandlerFunc(resultHandler.GetMyResults),
			),
		),
	)
	mux.Handle(
		"GET /api/v1/student/report-card",
		authenticate(
			middleware.RequireRole(model.RoleStudent)(
				http.HandlerFunc(resultHandler.GetMyReportCard),
			),
		),
	)
	mux.Handle("GET /api/v1/teacher/subject-assignments", authenticate(middleware.RequireRole(model.RoleTeacher)(http.HandlerFunc(teacherAssignmentHandler.GetMySubjectAssignments))))
	mux.Handle("GET /api/v1/teacher/classes/{class_id}/guardians", authenticate(middleware.RequireRole(model.RoleTeacher)(http.HandlerFunc(teacherAssignmentHandler.GetClassGuardians))))
	mux.Handle("GET /api/v1/admin/classes/{class_id}/guardians", authenticate(middleware.RequireRole(model.RoleAdmin)(http.HandlerFunc(teacherAssignmentHandler.GetClassGuardians))))
	// Attendance uses the existing authentication and role guards.
	for _, route := range []struct {
		pattern string
		role    model.Role
		handle  http.HandlerFunc
	}{
		{"POST /api/v1/teacher/attendance", model.RoleTeacher, attendanceHandler.Create},
		{"GET /api/v1/teacher/attendance", model.RoleTeacher, attendanceHandler.GetTeacher},
		{"GET /api/v1/teacher/attendance/history", model.RoleTeacher, attendanceHandler.GetTeacherHistory},
		{"GET /api/v1/student/attendance", model.RoleStudent, attendanceHandler.GetStudent},
		{"GET /api/v1/admin/attendance", model.RoleAdmin, attendanceHandler.GetAdmin},
		{"GET /api/v1/teacher/classes", model.RoleTeacher, attendanceHandler.GetClasses},
		{"GET /api/v1/teacher/classes/{class_id}/students", model.RoleTeacher, attendanceHandler.GetRoster},
	} {
		mux.Handle(route.pattern, authenticate(middleware.RequireRole(route.role)(route.handle)))
	}
	// My Students uses dedicated responses and current assignment permissions.
	for _, route := range []struct {
		pattern string
		handle  http.HandlerFunc
	}{
		{
			"GET /api/v1/teacher/my-students/classes",
			studentEnrollmentHandler.GetTeacherStudentClasses,
		},
		{
			"GET /api/v1/teacher/my-students/classes/{class_id}/students",
			studentEnrollmentHandler.GetTeacherStudentRoster,
		},
		{
			"GET /api/v1/teacher/my-students/classes/{class_id}/students/export",
			studentEnrollmentHandler.ExportTeacherStudents,
		},
	} {
		mux.Handle(
			route.pattern,
			authenticate(middleware.RequireRole(model.RoleTeacher)(route.handle)),
		)
	}
	return httpresponse.Router(mux)
}
