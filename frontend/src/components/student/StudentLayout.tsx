import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Bell, BookOpen, CalendarDays, ClipboardList, House,
  Menu, UserRound,
} from "lucide-react";
import LogoutButton from "../LogoutButton";
import { getMediaObjectUrl } from "../../services/mediaService";
import { getStudentProfile, type StudentProfile } from "../../services/studentDashboardService";
import {
  getStudentAnnouncementPage,
  STUDENT_ANNOUNCEMENT_COUNT_CHANGED,
} from "../../services/studentAnnouncementService";
import "./StudentLayout.css";

export type StudentLayoutContext = {
  name: string | null;
  studentId: string | null;
  profileError: string;
  profile: StudentProfile | null;
  profileLoading: boolean;
};

export default function StudentLayout() {
  const { pathname } = useLocation();
  const isDashboard = pathname === "/student/dashboard" || pathname === "/student";
  const [readyPath, setReadyPath] = useState<string | null>(null);
  const startsOnAnnouncements = useRef(pathname === "/student/announcements");
  const [unreadAnnouncements, setUnreadAnnouncements] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [profileError, setProfileError] = useState("");
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [picture, setPicture] = useState<string | null>(null);

  useEffect(() => {
    if (isDashboard) {
      setReadyPath(null);
      return;
    }
    const timeout = window.setTimeout(() => setReadyPath(pathname), 1000);
    return () => window.clearTimeout(timeout);
  }, [pathname, isDashboard]);

  useEffect(() => {
    let active = true;
    let generation = 0;
    let objectUrl: string | null = null;
    let controller: AbortController | null = null;

    async function loadPicture() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const current = ++generation;
      try {
        const url = await getMediaObjectUrl("profile-picture", request.signal);
        if (!active || current !== generation) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = url;
        setPicture(url);
      } catch {
        if (active && current === generation) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = null;
          setPicture(null);
        }
      }
    }

    const refresh = () => { void loadPicture(); };
    window.addEventListener("blueprint:profile-picture-updated", refresh);
    void loadPicture();
    return () => {
      active = false;
      controller?.abort();
      window.removeEventListener("blueprint:profile-picture-updated", refresh);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let receivedCount = false;

    function updateCount(event: Event) {
      const count = (event as CustomEvent<{ unreadCount?: number }>).detail?.unreadCount;
      if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) {
        receivedCount = true;
        setUnreadAnnouncements(count);
      }
    }

    window.addEventListener(STUDENT_ANNOUNCEMENT_COUNT_CHANGED, updateCount);
    if (!startsOnAnnouncements.current) {
      getStudentAnnouncementPage("all", "", 1, controller.signal)
        .then((page) => {
          if (!controller.signal.aborted && !receivedCount) {
            setUnreadAnnouncements(page.counts.unread);
          }
        })
        .catch(() => {
          // Leave the count unavailable; a successful page fetch can restore it.
        });
    }

    return () => {
      controller.abort();
      window.removeEventListener(STUDENT_ANNOUNCEMENT_COUNT_CHANGED, updateCount);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getStudentProfile(controller.signal)
      .then((profile) => {
        if (controller.signal.aborted) return;
        if (!profile || profile.role !== "STUDENT" ||
            !profile.user_id || !profile.full_name.trim()) {
          throw new Error("Student profile is unavailable.");
        }
        setName(profile.full_name);
        setStudentId(profile.user_id);
        setProfile(profile);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setProfileError(error instanceof Error ? error.message : "Unable to load your profile.");
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <div className={`student-layout${collapsed ? " student-layout--collapsed" : ""}`}>
      <aside className={`student-sidebar${isDashboard ? " student-sidebar--dashboard" : ""}`}>
        <div className="student-sidebar__brand">
          <BookOpen size={30} aria-hidden="true" />
          <div><strong>BluePrint</strong><span>Student Portal</span></div>
        </div>
        <nav aria-label="Student navigation">
          <NavLink to="/student/dashboard" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <House size={21} aria-hidden="true" /><span>Dashboard</span>
          </NavLink>
          <NavLink to="/student/results" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <ClipboardList size={21} aria-hidden="true" /><span>My Results</span>
          </NavLink>
          <NavLink to="/student/attendance" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <CalendarDays size={21} aria-hidden="true" /><span>My Attendance</span>
          </NavLink>
          <NavLink to="/student/timetable" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <CalendarDays size={21} aria-hidden="true" /><span>My Timetable</span>
          </NavLink>
          <NavLink to="/student/announcements" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <Bell size={21} aria-hidden="true" /><span>Announcements</span>
            {unreadAnnouncements !== null && unreadAnnouncements > 0 && (
              <span className="student-announcement-badge"
                aria-label={`${unreadAnnouncements} unread announcements`}>
                {unreadAnnouncements > 99 ? "99+" : unreadAnnouncements}
              </span>
            )}
          </NavLink>
          <NavLink to="/student/profile" className={({ isActive }) =>
            `student-sidebar__link${isActive ? " is-active" : ""}`}>
            <UserRound size={21} aria-hidden="true" /><span>My Profile</span>
          </NavLink>
        </nav>
        <LogoutButton className="student-sidebar__logout" />
      </aside>

      <div className="student-layout__main">
        <header className="student-topbar">
          <button type="button" onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}>
            <Menu size={22} aria-hidden="true" />
          </button>
          <div className="student-topbar__account">
            <NavLink to="/student/announcements"
              className="student-topbar__announcements"
              aria-label={unreadAnnouncements === null
                ? "Announcements: unread count unavailable"
                : `Announcements: ${unreadAnnouncements} unread`}>
              <Bell size={21} aria-hidden="true" />
              {unreadAnnouncements !== null && unreadAnnouncements > 0 && (
                <span className="student-announcement-badge" aria-hidden="true">
                  {unreadAnnouncements > 99 ? "99+" : unreadAnnouncements}
                </span>
              )}
            </NavLink>
            <span className="student-topbar__avatar" aria-hidden="true">
              {picture ? <img src={picture} alt="" onError={() => setPicture(null)} /> : name ? name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() : <UserRound size={20} />}
            </span>
            <strong>{name ?? "Student"}</strong>
          </div>
        </header>
        {!isDashboard && readyPath !== pathname ? (
          <div className="student-page-loader" role="status" aria-label="Loading page">
            <div className="student-loading-dots" aria-hidden="true"><span /><span /><span /></div>
            <p>Loading page...</p>
          </div>
        ) : <div key={pathname} className={isDashboard ? undefined : "student-page-enter"}><Outlet context={{
          name,
          studentId,
          profileError,
          profile,
          profileLoading: profile === null && !profileError,
        } satisfies StudentLayoutContext} /></div>}
      </div>
    </div>
  );
}
