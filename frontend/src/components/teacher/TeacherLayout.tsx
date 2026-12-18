
import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";

import TeacherSidebar from "./TeacherSidebar";
import TeacherTopbar from "./TeacherTopbar";

import "../admin/AdminLayout.css";

const PAGE_LOADING_DURATION = 1000;

function TeacherLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] =
    useState(false);
  const [loadedLocation, setLoadedLocation] = useState<string | null>(null);
  const location = useLocation();
  const isDashboard = location.pathname === "/teacher/dashboard" ||
    location.pathname === "/teacher";

  useEffect(() => {
    if (isDashboard) return;
    const timeout = window.setTimeout(() => {
      setLoadedLocation(location.key);
    }, PAGE_LOADING_DURATION);
    return () => window.clearTimeout(timeout);
  }, [isDashboard, location.key]);

  const pageLoading = !isDashboard && loadedLocation !== location.key;

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => !current);
  };

  return (
    <div className="admin-layout">
      <TeacherSidebar
        collapsed={sidebarCollapsed}
      />

      <div
        className={
          sidebarCollapsed
            ? "admin-main sidebar-collapsed"
            : "admin-main"
        }
      >
        <TeacherTopbar
          collapsed={sidebarCollapsed}
          onToggle={toggleSidebar}
        />

        {pageLoading ? (
          <div className="admin-page-loader" role="status" aria-label="Loading page">
            <div className="admin-loading-dots">
              <span />
              <span />
              <span />
            </div>
            <p>Loading page...</p>
          </div>
        ) : (
          <div
            key={location.key}
            className={isDashboard
              ? "admin-page-content"
              : "admin-page-content admin-page-enter"}
          >
            <Outlet />
          </div>
        )}
      </div>
    </div>
  );
}

export default TeacherLayout;
