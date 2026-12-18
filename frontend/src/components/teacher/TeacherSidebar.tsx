
import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  Bell,
  Megaphone,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  GraduationCap,
  House,
  LogOut,
  UserRound,
  UsersRound,
  ChartNoAxesColumn,
} from "lucide-react";

import LogoutButton from "../LogoutButton";
import "../admin/AdminSidebar.css";
import { resultRequest } from "../../services/resultService";
import { getMediaObjectUrl } from "../../services/mediaService";

type TeacherSidebarProps = {
  collapsed: boolean;
};

const teachingItems = [
  { label: "My Classes", icon: UsersRound, path: "/teacher/classes" },
  { label: "My Subjects", icon: BookOpen, path: "/teacher/subjects" },
  { label: "My Students", icon: GraduationCap, path: "/teacher/students" },
];

const academicItems = [
  { label: "My Timetable", icon: CalendarDays, path: "/teacher/timetable" },
  { label: "Attendance", icon: ClipboardCheck, path: "/teacher/attendance" },
];

function TeacherSidebar({ collapsed }: TeacherSidebarProps) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasClassReview, setHasClassReview] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [schoolLogo, setSchoolLogo] = useState<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let objectUrl: string | null = null;

    async function loadSchoolLogo() {
      try {
        const url = await getMediaObjectUrl("school-logo", controller.signal);
        if (!active) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSchoolLogo(url);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Unable to load school logo:", error);
        }
      }
    }

    void loadSchoolLogo();
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  useEffect(() => {
    let active = true;
    resultRequest<{ class_assignments?: unknown[] }>("teacher/result-options")
      .then((options) => {
        if (active) setHasClassReview((options.class_assignments?.length ?? 0) > 0);
      })
      .catch(() => {
        if (active) setHasClassReview(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (location.pathname.startsWith("/teacher/results") || location.pathname.startsWith("/teacher/class-result-review")) {
      setResultsOpen(true);
    }
  }, [location.pathname]);

  useEffect(() => {
    const handleCountChange = (event: Event) => {
      const detail = (
        event as CustomEvent<{ unreadCount?: number }>
      ).detail;
      if (typeof detail?.unreadCount === "number") {
        setUnreadCount(Math.max(0, detail.unreadCount));
      }
    };

    window.addEventListener(
      "teacher-notification-count-changed",
      handleCountChange,
    );
    return () => {
      window.removeEventListener(
        "teacher-notification-count-changed",
        handleCountChange,
      );
    };
  }, []);

  return (
    <aside className={`admin-sidebar${collapsed ? " collapsed" : ""}${
      location.pathname === "/teacher/dashboard" ? " sidebar-dashboard-animate" : ""
    }`}>
      <div className="sidebar-header">
        <div className="sidebar-brand">
          {schoolLogo ? (
            <img src={schoolLogo} alt="School logo" className="sidebar-brand-logo" />
          ) : (
            <BookOpen className="sidebar-brand-icon" aria-hidden="true" />
          )}
          <div className="sidebar-brand-text">
            <h2>BluePrint</h2>
            <span>Group of School</span>
          </div>
        </div>
      </div>

      <nav className="sidebar-nav" aria-label="Teacher navigation">
        <NavLink
          to="/teacher/dashboard"
          className={({ isActive }) =>
            `sidebar-link${isActive ? " active" : ""}`
          }
        >
          <House className="sidebar-icon" />
          <span className="sidebar-text">Dashboard</span>
        </NavLink>

        <div className="sidebar-section">
          <p className="sidebar-section-title">TEACHING</p>
          {teachingItems.map(({ label, icon: Icon, path }) => (
            <NavLink
              key={path}
              to={path}
              className={({ isActive }) =>
                `sidebar-link${isActive ? " active" : ""}`
              }
            >
              <Icon className="sidebar-icon" aria-hidden="true" />
              <span className="sidebar-text">{label}</span>
            </NavLink>
          ))}
        </div>

        <div className="sidebar-section">
          <p className="sidebar-section-title">ACADEMICS</p>
          {academicItems.map(({ label, icon: Icon, path }) => (
            <NavLink
              key={path}
              to={path}
              className={({ isActive }) =>
                `sidebar-link${isActive ? " active" : ""}`
              }
            >
              <Icon className="sidebar-icon" aria-hidden="true" />
              <span className="sidebar-text">{label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            className={`sidebar-link${location.pathname.startsWith("/teacher/results") || location.pathname.startsWith("/teacher/class-result-review") ? " active" : ""}`}
            aria-expanded={resultsOpen}
            aria-controls="teacher-results-submenu"
            onClick={() => setResultsOpen((open) => !open)}
            style={{
              width: "calc(100% - 13px)",
              background: "transparent",
              borderTop: 0,
              borderRight: 0,
              borderBottom: 0,
              cursor: "pointer",
              font: "inherit",
              textAlign: "left",
            }}
          >
            <ChartNoAxesColumn className="sidebar-icon" aria-hidden="true" />
            <span className="sidebar-text">Results</span>
            {!collapsed && (
              <ChevronDown
                className="sidebar-icon"
                aria-hidden="true"
                style={{
                  width: 16,
                  height: 16,
                  marginLeft: "auto",
                  transform: resultsOpen ? "rotate(180deg)" : undefined,
                  transition: "transform 0.2s ease",
                }}
              />
            )}
          </button>
          {resultsOpen && (
            <div id="teacher-results-submenu" aria-label="Results pages">
              <NavLink
                to="/teacher/results"
                title="Subject Results"
                className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}
                style={{ marginLeft: 18, width: "calc(100% - 31px)", minHeight: 42, fontSize: 14 }}
              >
                <BookOpen className="sidebar-icon" aria-hidden="true" />
                <span className="sidebar-text">Subject Results</span>
              </NavLink>
              {hasClassReview && (
                <NavLink
                  to="/teacher/class-result-review"
                  title="Class Result Review"
                  className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}
                  style={{ marginLeft: 18, width: "calc(100% - 31px)", minHeight: 42, fontSize: 14 }}
                >
                  <ClipboardList className="sidebar-icon" aria-hidden="true" />
                  <span className="sidebar-text">Class Result Review</span>
                </NavLink>
              )}
            </div>
          )}
        </div>

        <div className="sidebar-section">
          <p className="sidebar-section-title">COMMUNICATION</p>
          <NavLink
            to="/teacher/notifications"
            className={({ isActive }) =>
              `sidebar-link teacher-sidebar-notification-link${
                isActive ? " active" : ""
              }`
            }
          >
            <Bell className="sidebar-icon" aria-hidden="true" />
            <span className="sidebar-text">Notifications</span>
            {unreadCount > 0 && (
              <span
                className="teacher-sidebar-notification-badge"
                aria-label={`${unreadCount} unread notifications`}
              >
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </NavLink>
          <NavLink
            to="/teacher/announcements"
            className={({ isActive }) =>
              `sidebar-link${isActive ? " active" : ""}`
            }
          >
            <Megaphone className="sidebar-icon" aria-hidden="true" />
            <span className="sidebar-text">Announcements</span>
          </NavLink>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-section-title">ACCOUNT</p>
          <NavLink
            to="/teacher/profile"
            className={({ isActive }) =>
              `sidebar-link${isActive ? " active" : ""}`
            }
          >
            <UserRound className="sidebar-icon" />
            <span className="sidebar-text">My Profile</span>
          </NavLink>
        </div>
      </nav>

      <div className="sidebar-bottom">
        <LogoutButton className="sidebar-logout">
          <LogOut className="sidebar-icon" aria-hidden="true" />
          <span className="sidebar-text">Logout</span>
        </LogoutButton>
      </div>
    </aside>
  );
}

export default TeacherSidebar;
