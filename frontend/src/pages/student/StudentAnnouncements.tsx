import { useEffect, useRef, useState } from "react";
import { Megaphone, Search } from "lucide-react";
import {
  getStudentAnnouncementPage,
  markStudentAnnouncementRead,
  publishStudentAnnouncementCount,
  type AnnouncementStatus,
  type DeliveredStudentAnnouncement,
  type StudentAnnouncementPage,
} from "../../services/studentAnnouncementService";
import { attendancePageNumbers } from "./studentAttendanceUtils";
import "./StudentAnnouncements.css";

type FeedRequest = {
  status: AnnouncementStatus;
  search: string;
  page: number;
  revision: number;
};

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : "Unable to load announcements.";
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function AnnouncementDialog({
  announcement, reading, error, onRetry, onClose,
}: {
  announcement: DeliveredStudentAnnouncement;
  reading: boolean;
  error: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  return (
    <dialog ref={dialog} className="student-announcements__dialog"
      aria-labelledby="student-announcement-title" onClose={onClose}>
      <h2 id="student-announcement-title">{announcement.title}</h2>
      <time dateTime={announcement.published_at}>
        {dateLabel(announcement.published_at)}
      </time>
      <p className="student-announcements__message">{announcement.message}</p>
      {reading && <p role="status">Updating read status…</p>}
      {error && (
        <div className="student-announcements__error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={onRetry} disabled={reading}>
            Retry marking as read
          </button>
        </div>
      )}
      <button type="button" className="student-announcements__retry"
        onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  );
}

export default function StudentAnnouncements() {
  const [request, setRequest] = useState<FeedRequest>({
    status: "all", search: "", page: 1, revision: 0,
  });
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<{
    request: FeedRequest;
    value: StudentAnnouncementPage;
  } | null>(null);
  const [failure, setFailure] = useState<{
    request: FeedRequest;
    message: string;
  } | null>(null);
  const [selected, setSelected] = useState<DeliveredStudentAnnouncement | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const readInFlight = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRequest((current) => current.search === search.trim() ? current : {
        ...current, search: search.trim(), page: 1,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const value = await getStudentAnnouncementPage(
          request.status, request.search, request.page, controller.signal,
        );
        if (controller.signal.aborted) return;
        publishStudentAnnouncementCount(value.counts.unread);
        const lastPage = Math.max(1, Math.ceil(value.total / value.page_size));
        if (request.page > lastPage) {
          setRequest((current) => current === request
            ? { ...current, page: lastPage } : current);
          return;
        }
        setResult({ request, value });
      } catch (cause) {
        if (!controller.signal.aborted) {
          setFailure({ request, message: errorMessage(cause) });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [request]);

  const data = result?.request === request ? result.value : null;
  const error = failure?.request === request ? failure.message : "";
  const loading = !data && !error;
  const counts = result?.value.counts;
  const totalPages = data ? Math.ceil(data.total / data.page_size) : 0;
  const start = data?.announcements.length
    ? (data.page - 1) * data.page_size + 1 : 0;
  const end = data && start ? start + data.announcements.length - 1 : 0;

  function refresh() {
    setRequest((current) => ({ ...current, revision: current.revision + 1 }));
  }

  async function markRead(item: DeliveredStudentAnnouncement) {
    if (item.read_at || readInFlight.current) return;
    readInFlight.current = true;
    setReading(true);
    setReadError("");
    try {
      await markStudentAnnouncementRead(item.notification_id);
      if (mounted.current) refresh();
    } catch (cause) {
      if (mounted.current) setReadError(errorMessage(cause));
    } finally {
      readInFlight.current = false;
      if (mounted.current) setReading(false);
    }
  }

  function openAnnouncement(item: DeliveredStudentAnnouncement) {
    setSelected(item);
    setReadError("");
    void markRead(item);
  }

  function changePage(page: number) {
    if (!loading && page >= 1 && page <= totalPages && page !== request.page) {
      setRequest((current) => ({ ...current, page }));
    }
  }

  const emptyMessage = request.search
    ? "No announcements match your search."
    : request.status === "unread"
      ? "You're all caught up! No unread announcements."
      : request.status === "read"
        ? "You haven't read any announcements yet."
        : "No announcements available yet.";

  return (
    <main className="student-announcements" aria-busy={loading}>
      <section className="student-announcements__banner">
        <div>
          <h1>Announcements</h1>
          <p>Stay informed with important updates from your school, teachers and administrators.</p>
        </div>
        <Megaphone aria-hidden="true" />
      </section>

      <div className="student-announcements__toolbar">
        <div className="student-announcements__filters"
          role="group" aria-label="Announcement read status">
          {(["all", "unread", "read"] as const).map((status) => (
            <button key={status} type="button"
              aria-pressed={request.status === status}
              onClick={() => setRequest((current) =>
                current.status === status ? current : {
                  ...current, status, page: 1,
                })}>
              {status[0].toUpperCase() + status.slice(1)} ({counts?.[status] ?? "—"})
            </button>
          ))}
        </div>
        <label className="student-announcements__search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search announcements"
            placeholder="Search announcements..." value={search}
            maxLength={200} onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>

      {error ? (
        <div className="student-announcements__state student-announcements__error"
          role="alert">
          <p>{error}</p>
          <button type="button" className="student-announcements__retry"
            onClick={refresh}>Try again</button>
        </div>
      ) : loading ? (
        <p className="student-announcements__state" role="status">
          Loading announcements…
        </p>
      ) : !data?.announcements.length ? (
        <p className="student-announcements__state" role="status">
          {emptyMessage}
        </p>
      ) : (
        <ul className="student-announcements__list" aria-label="Announcements">
          {data.announcements.map((item) => (
            <li key={item.id}>
              <button type="button" disabled={reading}
                className={`student-announcements__card${
                  item.read_at ? "" : " student-announcements__card--unread"
                }`}
                onClick={() => openAnnouncement(item)}>
                <span className="student-announcements__icon">
                  <Megaphone size={24} aria-hidden="true" />
                </span>
                <span className="student-announcements__content">
                  <strong>{item.title}</strong>
                  <span className="student-announcements__preview">
                    {item.message}
                  </span>
                </span>
                <span className="student-announcements__meta">
                  <time dateTime={item.published_at}>{dateLabel(item.published_at)}</time>
                  {item.read_at ? <span>Read</span> : (
                    <span className="student-announcements__unread">Unread</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {data && (
        <footer className="student-announcements__footer">
          <p aria-live="polite">
            Showing {start}–{end} of {data.total} announcements
          </p>
          {totalPages > 0 && (
            <nav className="student-announcements__pagination"
              aria-label="Announcement pagination">
              <button type="button" disabled={request.page <= 1}
                onClick={() => changePage(request.page - 1)}>Previous</button>
              {attendancePageNumbers(request.page, totalPages).map((page, index) =>
                page === "ellipsis" ? <span key={`gap-${index}`}>…</span> : (
                  <button key={page} type="button" aria-label={`Page ${page}`}
                    aria-current={page === request.page ? "page" : undefined}
                    onClick={() => changePage(page)}>{page}</button>
                ),
              )}
              <button type="button" disabled={request.page >= totalPages}
                onClick={() => changePage(request.page + 1)}>Next</button>
            </nav>
          )}
        </footer>
      )}

      {selected && (
        <AnnouncementDialog announcement={selected} reading={reading}
          error={readError} onRetry={() => void markRead(selected)}
          onClose={() => setSelected(null)} />
      )}
    </main>
  );
}
