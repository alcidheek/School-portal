
import { Routes, Route, Navigate } from "react-router-dom";

import SessionMonitor from "./components/SessionMonitor";
import RoleGuard from "./components/RoleGuard";

import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import WelcomeSplash from "./components/WelcomeSplash";

// Admin layout and pages
import AdminLayout from "./components/admin/AdminLayout";
import AdminDashboard from "./pages/admin/AdminDashboard";
import UsersPage from "./pages/admin/UsersPage";
import AddUserPage from "./pages/admin/AddUserPage";
import StudentEnrollment from "./pages/admin/StudentEnrollment";
import TeacherAssignment from "./pages/admin/TeacherAssignment";
import Classes from "./pages/admin/Classes";
import Subjects from "./pages/admin/Subjects";
import Attendance from "./pages/admin/Attendance";
import AcademicSessions from "./pages/admin/AcademicSessions";
import Settings from "./pages/admin/Settings";

// Results
import ResultWorkflow from "./pages/results/ResultWorkflow";
import PublishedResults from "./pages/results/PublishedResults";
import ClassResultReview from "./pages/results/ClassResultReview";

// Teacher and Student dashboards
import TeacherDashboard from "./pages/teacher/TeacherDashboard";
import TeacherAttendance from "./pages/teacher/TeacherAttendance";
import TeacherNotifications from "./pages/teacher/TeacherNotifications";
import TeacherAnnouncements from "./pages/teacher/TeacherAnnouncements";
import TeacherProfile from "./pages/teacher/TeacherProfile";
import TeacherTimetable from "./pages/teacher/TeacherTimetable";
import TeacherStudents from "./pages/teacher/TeacherStudents";
import TeacherSubjects from "./pages/teacher/TeacherSubjects";
import TeacherClasses from "./pages/teacher/TeacherClasses";
import StudentDashboard from "./pages/student/StudentDashboard";
import StudentAttendance from "./pages/student/StudentAttendance";
import StudentTimetable from "./pages/student/StudentTimetable";
import StudentAnnouncements from "./pages/student/StudentAnnouncements";
import StudentProfile from "./pages/student/StudentProfile";
import StudentLayout from "./components/student/StudentLayout";
import Timetable from "./pages/admin/Timetable";
import TeacherLayout from "./components/teacher/TeacherLayout";

import Announcements from "./pages/admin/Announcements";

function App() {
  return (
    <>
      <SessionMonitor />

      <Routes>
        {/* PUBLIC ROUTES */}

       <Route path="/" element={<WelcomeSplash />} />

        <Route
          path="/forgot-password"
          element={<ForgotPasswordPage />}
        />

        <Route
          path="/reset-password"
          element={<ResetPasswordPage />}
        />

        {/* ADMIN ROUTES */}

        <Route element={<RoleGuard role="ADMIN" />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route
              path="dashboard"
              element={<AdminDashboard />}
            />

            <Route
              path="users"
              element={<UsersPage />}
            />

            <Route
              path="users/new"
              element={<AddUserPage />}
            />

            <Route
              path="student-enrollments"
              element={<StudentEnrollment />}
            />

            <Route
              path="teacher-assignments"
              element={<TeacherAssignment />}
            />

            <Route
              path="classes"
              element={<Classes />}
            />

            <Route
              path="subjects"
              element={<Subjects />}
            />

            <Route
  path="timetable"
  element={<Timetable />}
/>

<Route
  path="announcements"
  element={<Announcements/>}
/>

            <Route
              path="academic-sessions"
              element={<AcademicSessions />}
            />

            <Route
              path="attendance"
              element={<Attendance />}
            />

            <Route
              path="results"
              element={<ResultWorkflow />}
            />

            <Route
              path="class-result-review"
              element={<ClassResultReview role="admin" />}
            />

            {/* SETTINGS */}

            <Route
              path="settings"
              element={<Settings />}
            />

            {/* Preserve existing Account Security URL */}

            <Route
              path="settings/account-security"
              element={
                <Navigate
                  to="/admin/settings?tab=account-security"
                  replace
                />
              }
            />
          </Route>

          
        </Route>

        {/* TEACHER ROUTES */}

        {/* TEACHER ROUTES */}

<Route element={<RoleGuard role="TEACHER" />}>
  <Route path="/teacher" element={<TeacherLayout />}>
    <Route index element={<Navigate to="dashboard" replace />} />

    <Route
      path="dashboard"
      element={<TeacherDashboard />}
    />

    <Route
      path="profile"
      element={<TeacherProfile />}
    />

    <Route
      path="attendance"
      element={<TeacherAttendance />}
    />

    <Route
      path="timetable"
      element={<TeacherTimetable />}
    />

    <Route
      path="students"
      element={<TeacherStudents />}
    />

    <Route
      path="classes"
      element={<TeacherClasses />}
    />

    <Route
      path="subjects"
      element={<TeacherSubjects />}
    />

    <Route
      path="notifications"
      element={<TeacherNotifications />}
    />

    <Route
      path="announcements"
      element={<TeacherAnnouncements />}
    />

    <Route
      path="results"
      element={<ResultWorkflow teacher />}
    />

    <Route
      path="class-result-review"
      element={<ClassResultReview role="teacher" />}
    />
  </Route>
</Route>
        {/* STUDENT ROUTES */}

        <Route element={<RoleGuard role="STUDENT" />}>
          <Route path="/student" element={<StudentLayout />}>
            <Route path="dashboard" element={<StudentDashboard />} />
            <Route path="results" element={<PublishedResults />} />
            <Route path="attendance" element={<StudentAttendance />} />
            <Route path="timetable" element={<StudentTimetable />} />
            <Route path="announcements" element={<StudentAnnouncements />} />
            <Route path="profile" element={<StudentProfile />} />
          </Route>
        </Route>
      </Routes>
    </>
  );
}

export default App;
