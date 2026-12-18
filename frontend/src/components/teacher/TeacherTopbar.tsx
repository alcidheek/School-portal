
import { useEffect, useState } from "react";
import { Bell, ChevronDown, Menu, Search, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { resultRequest } from "../../services/resultService";
import { getMediaObjectUrl } from "../../services/mediaService";

import "../admin/AdminTopbar.css";

import "./TeacherTopbar.css";

type TeacherTopbarProps = {
  collapsed: boolean;
  onToggle: () => void;
};

type UnreadCountResponse = {
  unread_count: number;
};

function TeacherTopbar({
  collapsed,
  onToggle,
}: TeacherTopbarProps) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [profilePicture, setProfilePicture] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    let controller: AbortController | null = null;
    let generation = 0;

    async function loadPicture() {
      controller?.abort();
      const currentController = new AbortController();
      controller = currentController;
      const currentGeneration = ++generation;
      try {
        const url = await getMediaObjectUrl("profile-picture", currentController.signal);
        if (!active || currentGeneration !== generation) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = url;
        setProfilePicture(url);
      } catch (error) {
        if (active && !currentController.signal.aborted) {
          console.error("Unable to load profile picture:", error);
        }
      }
    }

    const handlePictureChange = () => { void loadPicture(); };
    window.addEventListener("blueprint:profile-picture-updated", handlePictureChange);
    void loadPicture();
    return () => {
      active = false;
      controller?.abort();
      window.removeEventListener("blueprint:profile-picture-updated", handlePictureChange);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const handleCountChange = (event: Event) => {
      const detail = (
        event as CustomEvent<{ unreadCount?: number }>
      ).detail;
      if (typeof detail?.unreadCount === "number" && active) {
        setUnreadCount(Math.max(0, detail.unreadCount));
      }
    };
    window.addEventListener(
      "teacher-notification-count-changed",
      handleCountChange,
    );

    async function loadUnreadCount() {
      try {
        const result = await resultRequest<UnreadCountResponse>(
          "teacher/notifications/unread-count"
        );

        if (active) {
          setUnreadCount(result.unread_count);
          window.dispatchEvent(
            new CustomEvent("teacher-notification-count-changed", {
              detail: { unreadCount: result.unread_count },
            }),
          );
        }
      } catch (error) {
        if (active) {
          console.error("Unable to load unread count:", error);
        }
      }
    }

    void loadUnreadCount();

    const interval = window.setInterval(() => {
      void loadUnreadCount();
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener(
        "teacher-notification-count-changed",
        handleCountChange,
      );
    };
  }, []);

  return (
    <header className="admin-topbar">
      <div className="teacher-topbar-left">
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="teacher-topbar-toggle"
        >
          <Menu size={21} />
        </button>

        <div className="teacher-topbar-search">
          <Search size={18} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search classes and subjects..."
            aria-label="Search classes and subjects"
          />
        </div>
      </div>

      <div className="teacher-topbar-right">
        <div className="teacher-topbar-notification">
          <button
            type="button"
            className="teacher-topbar-icon-button"
            aria-label={`Notifications: ${unreadCount} unread`}
            onClick={() => {
              setShowProfileMenu(false);
              navigate("/teacher/notifications");
            }}
          >
            <Bell size={21} />

            {unreadCount > 0 && (
              <span className="teacher-topbar-badge">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

        </div>

        <div className="teacher-topbar-account">
          <button
            type="button"
            className="teacher-topbar-account-button"
            onClick={() => {
              setShowProfileMenu((current) => !current);
            }}
            aria-expanded={showProfileMenu}
          >
            <div className="teacher-topbar-avatar">
              {profilePicture ? (
                <img src={profilePicture} alt="" />
              ) : (
                <UserRound size={20} aria-hidden="true" />
              )}
            </div>

            <div className="teacher-topbar-account-text">
              <strong>Teacher</strong>
              <span>Teacher Portal</span>
            </div>

            <ChevronDown size={16} />
          </button>

          {showProfileMenu && (
            <div className="teacher-topbar-dropdown account-dropdown">
              <Link
                to="/teacher/profile"
                onClick={() => setShowProfileMenu(false)}
              >
                My Profile
              </Link>
              <Link
                to="/teacher/dashboard"
                onClick={() => setShowProfileMenu(false)}
              >
                Dashboard
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default TeacherTopbar;
