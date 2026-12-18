import { useEffect, useMemo, useState } from "react";
import { Bell, CalendarDays, Check, Megaphone } from "lucide-react";

import {
  getTeacherUnreadCount,
  listTeacherNotifications,
  markAllTeacherNotificationsRead,
  markTeacherNotificationRead,
  type TeacherNotification,
} from "../../services/teacherNotificationService";

import "./TeacherNotifications.css";

type NotificationFilter =
  | "all"
  | "announcements"
  | "lesson-reminders"
  | "unread";

const unreadCountEvent = "teacher-notification-count-changed";

function publishUnreadCount(count: number) {
  window.dispatchEvent(
    new CustomEvent(unreadCountEvent, {
      detail: { unreadCount: count },
    }),
  );
}

function formatReceivedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function previewMessage(message: string) {
  const trimmed = message.trim();
  return trimmed.length > 150
    ? `${trimmed.slice(0, 150).trimEnd()}…`
    : trimmed;
}

function notificationIsUnread(notification: TeacherNotification) {
  return !notification.read_at;
}

function TeacherNotifications() {
  const [notifications, setNotifications] = useState<TeacherNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadNotifications() {
      try {
        const [items, count] = await Promise.all([
          listTeacherNotifications(100),
          getTeacherUnreadCount(),
        ]);

        if (!active) return;
        setNotifications(items);
        setUnreadCount(count);
        publishUnreadCount(count);
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load notifications. Please try again.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadNotifications();
    return () => {
      active = false;
    };
  }, []);

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((notification) => {
        if (filter === "announcements") {
          return notification.type === "ANNOUNCEMENT";
        }
        if (filter === "lesson-reminders") {
          return notification.type === "LESSON_REMINDER";
        }
        if (filter === "unread") return notificationIsUnread(notification);
        return true;
      }),
    [filter, notifications],
  );

  async function markOneAsRead(notification: TeacherNotification) {
    if (pendingId || !notificationIsUnread(notification)) return;

    setPendingId(notification.id);
    setError("");
    try {
      await markTeacherNotificationRead(notification.id);

      const readAt = new Date().toISOString();
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, read_at: readAt } : item,
        ),
      );

      const nextCount = Math.max(0, (unreadCount ?? 0) - 1);
      setUnreadCount(nextCount);
      publishUnreadCount(nextCount);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Unable to mark this notification as read.",
      );
    } finally {
      setPendingId(null);
    }
  }

  async function markAllAsRead() {
    if (
      markingAll ||
      pendingId ||
      unreadCount === null ||
      unreadCount === 0
    ) return;

    setMarkingAll(true);
    setError("");
    try {
      const { updated_count: updatedCount } =
        await markAllTeacherNotificationsRead();

      const readAt = new Date().toISOString();
      setNotifications((current) =>
        current.map((item) =>
          notificationIsUnread(item) ? { ...item, read_at: readAt } : item,
        ),
      );

      const nextCount = Math.max(
        0,
        (unreadCount ?? updatedCount) - updatedCount,
      );
      setUnreadCount(nextCount);
      publishUnreadCount(nextCount);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Unable to mark notifications as read.",
      );
    } finally {
      setMarkingAll(false);
    }
  }

  const filters: { id: NotificationFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "announcements", label: "Announcements" },
    { id: "lesson-reminders", label: "Lesson Reminders" },
    { id: "unread", label: "Unread" },
  ];

  return (
    <main className="teacher-notifications">
      <header className="teacher-notifications__header">
        <div className="teacher-notifications__title-row">
          <span className="teacher-notifications__heading-icon">
            <Bell size={22} aria-hidden="true" />
          </span>
          <div>
            <h1>Notifications</h1>
            <p className="teacher-notifications__subtitle">
              Stay updated with announcements and lesson reminders from the
              school.
            </p>
          </div>
        </div>

        <p className="teacher-notifications__unread-count" aria-live="polite">
          {unreadCount === null
            ? loading
              ? "Checking unread notifications…"
              : "Unread count unavailable."
            : unreadCount === 0
              ? "You're all caught up!"
              : `You have ${unreadCount} unread notification${
                  unreadCount === 1 ? "" : "s"
                }.`}
        </p>
      </header>

      <div className="teacher-notifications__toolbar">
        <div className="teacher-notifications__filters" aria-label="Filter notifications">
          {filters.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="teacher-notifications__filter"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="teacher-notifications__mark-all"
          disabled={
            unreadCount === null ||
            unreadCount === 0 ||
            markingAll ||
            pendingId !== null
          }
          onClick={() => void markAllAsRead()}
        >
          {markingAll ? "Marking…" : "Mark All as Read"}
        </button>
      </div>

      {error && (
        <p className="teacher-notifications__state teacher-notifications__error" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="teacher-notifications__state" role="status">
          Loading notifications…
        </p>
      ) : visibleNotifications.length === 0 ? (
        <p className="teacher-notifications__state" role="status">
          {filter === "unread"
            ? "You're all caught up!"
            : "No notifications to show."}
        </p>
      ) : (
        <>
          <div className="teacher-notifications__list">
            {visibleNotifications.map((notification) => {
              const unread = notificationIsUnread(notification);
              const expanded = expandedId === notification.id;
              const isAnnouncement = notification.type === "ANNOUNCEMENT";
              const CategoryIcon = isAnnouncement ? Megaphone : CalendarDays;

              return (
                <article
                  key={notification.id}
                  className={`teacher-notifications__card${
                    unread ? " teacher-notifications__card--unread" : ""
                  }`}
                >
                  <CategoryIcon
                    className="teacher-notifications__card-icon"
                    size={20}
                    aria-hidden="true"
                  />

                  <div className="teacher-notifications__card-content">
                    <button
                      type="button"
                      className="teacher-notifications__open"
                      aria-expanded={expanded}
                      onClick={() =>
                        setExpandedId(expanded ? null : notification.id)
                      }
                    >
                      <span className="teacher-notifications__card-title">
                        {notification.title}
                      </span>
                      <span className="teacher-notifications__message">
                        {expanded
                          ? notification.message
                          : previewMessage(notification.message)}
                      </span>
                    </button>

                    <div className="teacher-notifications__meta">
                      <span
                        className={`teacher-notifications__category ${
                          isAnnouncement
                            ? "teacher-notifications__category--announcement"
                            : "teacher-notifications__category--lesson"
                        }`}
                      >
                        <CategoryIcon size={13} aria-hidden="true" />
                        {isAnnouncement ? "Announcement" : "Lesson Reminder"}
                      </span>

                      <time dateTime={notification.created_at}>
                        {formatReceivedAt(notification.created_at)}
                      </time>

                      {!unread && (
                        <span className="teacher-notifications__read-state">
                          <Check size={13} aria-hidden="true" />
                          Read
                        </span>
                      )}
                    </div>
                  </div>

                  {unread && (
                    <button
                      type="button"
                      className="teacher-notifications__read-action"
                      disabled={pendingId === notification.id}
                      onClick={() => void markOneAsRead(notification)}
                    >
                      {pendingId === notification.id
                        ? "Saving…"
                        : "Mark as Read"}
                    </button>
                  )}
                </article>
              );
            })}
          </div>

          {notifications.length === 100 && (
            <p className="teacher-notifications__history-note">
              Showing the latest 100 notifications.
            </p>
          )}
        </>
      )}
    </main>
  );
}

export default TeacherNotifications;
