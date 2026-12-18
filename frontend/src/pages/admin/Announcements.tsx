import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { authenticatedFetch } from "../../services/authSession";
import { readApiResponse } from "../../services/apiResponse";
import { getClasses, type SchoolClass } from "../../services/classService";
import "./Announcements.css";

export type AnnouncementAudience = "ALL" | "TEACHERS" | "STUDENTS" | "CLASSES";

export interface Announcement {
  id: string;
  created_by: string;
  title: string;
  message: string;
  audience: AnnouncementAudience;
  class_ids: string[];
  created_at: string;
  published_at: string | null;
}

interface AnnouncementFormData {
  title: string;
  message: string;
  audience: AnnouncementAudience;
  class_ids: string[];
}

interface AnnouncementsResponse {
  announcements: Announcement[];
}

type ModalType = "form" | "publish" | "delete" | null;
type StatusFilter = "ALL" | "PUBLISHED" | "DRAFT";

const EMPTY_FORM: AnnouncementFormData = {
  title: "",
  message: "",
  audience: "ALL",
  class_ids: [],
};

function dateLabel(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function audienceLabel(audience: AnnouncementAudience): string {
  switch (audience) {
    case "ALL": return "Teachers & Students";
    case "TEACHERS": return "Teachers";
    case "STUDENTS": return "Students";
    case "CLASSES": return "Selected Classes";
  }
}

export default function Announcements() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [classesLoading, setClassesLoading] = useState(true);
  const [classesError, setClassesError] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [modal, setModal] = useState<ModalType>(null);
  const [selected, setSelected] = useState<Announcement | null>(null);
  const [form, setForm] = useState<AnnouncementFormData>({ ...EMPTY_FORM });

  const request = useCallback(async <T,>(path: string, options: RequestInit = {}): Promise<T | null> => {
    const token = localStorage.getItem("token");
    const response = await authenticatedFetch(`http://localhost:8080${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });

    if (response.status === 204) return null;
    return readApiResponse<T>(response, "Announcement request failed");
  }, []);

  const loadAnnouncements = useCallback(async () => {
    try {
      const result = await request<AnnouncementsResponse>("/api/v1/admin/announcements");
      setAnnouncements(result?.announcements ?? []);
      return "";
    } catch (err) {
      return err instanceof Error ? err.message : "Unable to load announcements.";
    }
  }, [request]);

  useEffect(() => {
    let active = true;

    async function loadInitialData() {
      const [announcementError] = await Promise.all([
        loadAnnouncements(),
        getClasses()
          .then((records) => {
            if (active) setClasses(records);
          })
          .catch((err: unknown) => {
            if (active) setClassesError(err instanceof Error ? err.message : "Unable to load classes.");
          })
          .finally(() => {
            if (active) setClassesLoading(false);
          }),
      ]);

      if (active) {
        setError(announcementError);
        setLoading(false);
      }
    }

    void loadInitialData();
    return () => { active = false; };
  }, [loadAnnouncements]);

  async function refreshAnnouncements(successMessage: string) {
    setNotice(successMessage);
    setError("");
    setLoading(true);
    const refreshError = await loadAnnouncements();
    setLoading(false);
    if (refreshError) {
      setError(`The operation succeeded, but the announcement list could not be refreshed: ${refreshError}`);
    }
  }

  const stats = useMemo(() => ({
    total: announcements.length,
    published: announcements.filter((item) => Boolean(item.published_at)).length,
    drafts: announcements.filter((item) => !item.published_at).length,
  }), [announcements]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return announcements.filter((item) => {
      const matchesSearch = item.title.toLowerCase().includes(query) || item.message.toLowerCase().includes(query);
      const matchesFilter = filter === "ALL" ||
        (filter === "PUBLISHED" && Boolean(item.published_at)) ||
        (filter === "DRAFT" && !item.published_at);
      return matchesSearch && matchesFilter;
    });
  }, [announcements, filter, search]);

  function openCreate() {
    setSelected(null);
    setForm({ ...EMPTY_FORM, class_ids: [] });
    setError("");
    setModal("form");
  }

  function openEdit(item: Announcement) {
    if (item.published_at) return;
    setSelected(item);
    setForm({
      title: item.title,
      message: item.message,
      audience: item.audience,
      class_ids: [...(item.class_ids ?? [])],
    });
    setError("");
    setModal("form");
  }

  function closeModal() {
    if (working) return;
    setModal(null);
    setSelected(null);
    setError("");
  }

  function changeAudience(audience: AnnouncementAudience) {
    setForm((previous) => ({
      ...previous,
      audience,
      class_ids: audience === "CLASSES" ? previous.class_ids : [],
    }));
  }

  function toggleClass(classId: string) {
    setForm((previous) => ({
      ...previous,
      class_ids: previous.class_ids.includes(classId)
        ? previous.class_ids.filter((id) => id !== classId)
        : [...previous.class_ids, classId],
    }));
  }

  async function saveAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    if (!form.title.trim() || !form.message.trim()) {
      setError("Title and message are required.");
      return;
    }
    if (form.audience === "CLASSES" && form.class_ids.length === 0) {
      setError("Select at least one class.");
      return;
    }

    setWorking(true);
    setError("");
    try {
      const path = selected
        ? `/api/v1/admin/announcements/${encodeURIComponent(selected.id)}`
        : "/api/v1/admin/announcements";
      await request<Announcement>(path, {
        method: selected ? "PATCH" : "POST",
        body: JSON.stringify({
          title: form.title.trim(),
          message: form.message.trim(),
          audience: form.audience,
          class_ids: form.audience === "CLASSES" ? form.class_ids : [],
        }),
      });
      setModal(null);
      setSelected(null);
      await refreshAnnouncements(selected ? "Announcement updated successfully." : "Announcement saved as a draft.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the announcement.");
    } finally {
      setWorking(false);
    }
  }

  function openAction(action: "publish" | "delete", item: Announcement) {
    setSelected(item);
    setError("");
    setModal(action);
  }

  async function confirmAction() {
    if (!selected || working) return;
    const action = modal;
    if (action !== "publish" && action !== "delete") return;
    setWorking(true);
    setError("");
    try {
      const path = `/api/v1/admin/announcements/${encodeURIComponent(selected.id)}`;
      if (action === "publish") {
        await request<null>(`${path}/publish`, { method: "POST" });
        setNotice("Announcement published successfully.");
      } else {
        await request<null>(path, { method: "DELETE" });
        setNotice("Announcement deleted successfully.");
      }
      setModal(null);
      setSelected(null);
      await refreshAnnouncements(action === "publish" ? "Announcement published successfully." : "Announcement deleted successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The action could not be completed.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="bp-announcements">
      <div className="bp-page-heading">
        <div>
          <h1>Announcements</h1>
          <p>Create and manage school announcements</p>
        </div>
        <button type="button" className="bp-primary" onClick={openCreate}>
          + Create Announcement
        </button>
      </div>

      <div className="bp-summary">
        {([
          { label: "Total Announcements", value: stats.total, icon: "◉", color: "blue" },
          { label: "Published", value: stats.published, icon: "✓", color: "green" },
          { label: "Drafts", value: stats.drafts, icon: "✎", color: "purple" },
        ] as const).map((card) => (
          <div className="bp-stat" key={card.label}>
            <div className={`bp-stat-icon ${card.color}`} aria-hidden="true">{card.icon}</div>
            <div>
              <span>{card.label}</span>
              <strong>{card.value}</strong>
              <small>School announcements</small>
            </div>
          </div>
        ))}
      </div>

      {notice && (
        <div className="bp-notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notification">×</button>
        </div>
      )}

      <section className="bp-panel">
        <div className="bp-panel-heading">
          <h2>All Announcements</h2>
          <p>View and manage school notices</p>
        </div>
        <div className="bp-toolbar">
          <input
            type="search"
            placeholder="Search announcements..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search announcements"
          />
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as StatusFilter)}
            aria-label="Filter announcements by status"
          >
            <option value="ALL">All Statuses</option>
            <option value="PUBLISHED">Published</option>
            <option value="DRAFT">Drafts</option>
          </select>
        </div>

      {error && !modal && <p className="bp-error" role="alert">{error}</p>}
      {classesError && <p className="bp-error" role="alert">Unable to load classes: {classesError}</p>}

        <div className="bp-table-scroll">
          <table className="bp-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Audience</th>
                <th>Status</th>
                <th>Created</th>
                <th>Published</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="bp-empty">Loading announcements...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="bp-empty">No announcements found.</td></tr>
              ) : filtered.map((item) => (
                <tr key={item.id}>
                  <td>
                    <strong>{item.title}</strong>
                    <small className="bp-message-preview">{item.message}</small>
                  </td>
                  <td>{item.audience === "CLASSES"
                    ? `${item.class_ids?.length ?? 0} Class(es)`
                    : audienceLabel(item.audience)}</td>
                  <td>
                    <span className={`bp-status ${item.published_at ? "published" : "draft"}`}>
                      {item.published_at ? "Published" : "Draft"}
                    </span>
                  </td>
                  <td>{dateLabel(item.created_at)}</td>
                  <td>{dateLabel(item.published_at)}</td>
                  <td>
                    <div className="bp-row-actions">
                      {!item.published_at && (
                        <>
                          <button type="button" onClick={() => openEdit(item)}>Edit</button>
                          <button type="button" onClick={() => openAction("publish", item)}>Publish</button>
                        </>
                      )}
                      <button type="button" className="danger" onClick={() => openAction("delete", item)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bp-table-footer">Showing {filtered.length} announcement(s)</div>
      </section>

      {modal && (
        <div className="bp-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeModal();
        }}>
          <div
            className="bp-modal"
            role="dialog"
            aria-modal="true"
            aria-label={modal === "form" ? "Announcement editor" : "Confirm announcement action"}
          >
            {modal === "form" ? (
              <form onSubmit={(event) => void saveAnnouncement(event)}>
                <div className="bp-modal-header">
                  <h2>{selected ? "Edit Announcement" : "Create Announcement"}</h2>
                  <button type="button" onClick={closeModal} disabled={working} aria-label="Close dialog">×</button>
                </div>
                <label>
                  Announcement Title
                  <input
                    type="text"
                    value={form.title}
                    maxLength={200}
                    required
                    onChange={(event) => setForm((previous) => ({ ...previous, title: event.target.value }))}
                    placeholder="Enter announcement title"
                  />
                </label>
                <label>
                  Message
                  <textarea
                    value={form.message}
                    required
                    rows={5}
                    onChange={(event) => setForm((previous) => ({ ...previous, message: event.target.value }))}
                    placeholder="Write your announcement..."
                  />
                </label>
                <label>
                  Target Audience
                  <select
                    value={form.audience}
                    onChange={(event) => changeAudience(event.target.value as AnnouncementAudience)}
                  >
                    <option value="ALL">Everyone (Teachers and Students)</option>
                    <option value="TEACHERS">All Teachers</option>
                    <option value="STUDENTS">All Students</option>
                    <option value="CLASSES">Specific Classes</option>
                  </select>
                </label>
                {form.audience === "CLASSES" && (
                  <fieldset className="bp-class-list">
                    <legend>Select Classes</legend>
                    {classesLoading ? (
                      <p>Loading classes...</p>
                    ) : classesError ? (
                      <p>Classes could not be loaded. Close and reopen this page to try again.</p>
                    ) : classes.length === 0 ? (
                      <p>No classes are available.</p>
                    ) : classes.map((schoolClass) => (
                      <label key={schoolClass.id} className="bp-class-option">
                        <input
                          type="checkbox"
                          checked={form.class_ids.includes(schoolClass.id)}
                          onChange={() => toggleClass(schoolClass.id)}
                        />
                        {schoolClass.name} ({schoolClass.level})
                      </label>
                    ))}
                  </fieldset>
                )}
                {error && <p className="bp-error" role="alert">{error}</p>}
                <div className="bp-modal-actions">
                  <button type="button" className="bp-secondary" onClick={closeModal} disabled={working}>Cancel</button>
                  <button type="submit" className="bp-primary" disabled={working}>
                    {working ? "Saving..." : "Save Draft"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="bp-modal-header">
                  <h2>{modal === "publish" ? "Publish Announcement" : "Delete Announcement"}</h2>
                  <button type="button" onClick={closeModal} disabled={working} aria-label="Close dialog">×</button>
                </div>
                <p>{modal === "publish"
                  ? `Publish "${selected?.title}" and notify the intended recipients?`
                  : `Delete "${selected?.title}"? It will be hidden from announcement management.`}</p>
                {error && <p className="bp-error" role="alert">{error}</p>}
                <div className="bp-modal-actions">
                  <button type="button" className="bp-secondary" onClick={closeModal} disabled={working}>Cancel</button>
                  <button
                    type="button"
                    className={modal === "delete" ? "bp-danger" : "bp-primary"}
                    onClick={() => void confirmAction()}
                    disabled={working}
                  >
                    {working ? "Processing..." : modal === "publish" ? "Publish" : "Delete"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
