import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Megaphone,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import type { MouseEvent as ReactMouseEvent } from "react";

import {
  createTeacherAnnouncementDraft,
  deleteTeacherAnnouncement,
  getTeacherActivePeriod,
  listTeacherAnnouncementClasses,
  listTeacherAnnouncements,
  publishTeacherAnnouncement,
  updateTeacherAnnouncementDraft,
  type TeacherAnnouncement,
  type TeacherAnnouncementClass,
  type TeacherAnnouncementInput,
} from "../../services/teacherAnnouncementService";

import "./TeacherAnnouncements.css";

type StatusFilter = "all" | "published" | "drafts";
type Dialog = "editor" | "publish" | "delete" | null;

type AnnouncementForm = {
  title: string;
  message: string;
  class_ids: string[];
};

type OpenMenu = {
  announcement: TeacherAnnouncement;
  left: number;
  top: number;
};

type PublishRequest = {
  announcement: TeacherAnnouncementInput;
  existingId: string | null;
};

const EMPTY_FORM: AnnouncementForm = {
  title: "",
  message: "",
  class_ids: [],
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function dateLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function messagePreview(message: string) {
  const trimmed = message.trim();
  return trimmed.length > 120 ? `${trimmed.slice(0, 120).trimEnd()}…` : trimmed;
}

function TeacherAnnouncements() {
  const [announcements, setAnnouncements] = useState<TeacherAnnouncement[]>([]);
  const [classes, setClasses] = useState<TeacherAnnouncementClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [classesLoading, setClassesLoading] = useState(true);
  const [classesError, setClassesError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [classFilter, setClassFilter] = useState("all");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [selected, setSelected] = useState<TeacherAnnouncement | null>(null);
  const [form, setForm] = useState<AnnouncementForm>(EMPTY_FORM);
  const [formNotice, setFormNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu | null>(null);
  const [publishRequest, setPublishRequest] =
    useState<PublishRequest | null>(null);
  const [publishError, setPublishError] = useState("");

  const menuRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const formIntentRef = useRef<"draft" | "publish">("draft");

  const refreshAnnouncements = useCallback(async () => {
    const items = await listTeacherAnnouncements();
    setAnnouncements(items);
  }, []);

  const loadAnnouncements = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await refreshAnnouncements();
    } catch (loadError) {
      setError(errorMessage(loadError, "Unable to load announcements."));
    } finally {
      setLoading(false);
    }
  }, [refreshAnnouncements]);

  const loadAssignedClasses = useCallback(async () => {
    setClassesLoading(true);
    setClassesError("");
    try {
      const period = await getTeacherActivePeriod();
      const assignedClasses = await listTeacherAnnouncementClasses(period);
      setClasses(assignedClasses);
    } catch (loadError) {
      setClassesError(
        errorMessage(loadError, "Unable to load your assigned classes."),
      );
    } finally {
      setClassesLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadInitialData() {
      try {
        const items = await listTeacherAnnouncements();
        if (active) setAnnouncements(items);
      } catch (loadError) {
        if (active) {
          setError(errorMessage(loadError, "Unable to load announcements."));
        }
      } finally {
        if (active) setLoading(false);
      }

      try {
        const period = await getTeacherActivePeriod();
        const assignedClasses = await listTeacherAnnouncementClasses(period);
        if (active) setClasses(assignedClasses);
      } catch (loadError) {
        if (active) {
          setClassesError(
            errorMessage(loadError, "Unable to load your assigned classes."),
          );
        }
      } finally {
        if (active) setClassesLoading(false);
      }
    }

    void loadInitialData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!openMenu) return;

    function closeOnOutsideClick(event: globalThis.MouseEvent) {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setOpenMenu(null);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenMenu(null);
    }

    function closeOnViewportChange() {
      setOpenMenu(null);
    }

    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnViewportChange);
    window.addEventListener("scroll", closeOnViewportChange, true);

    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnViewportChange);
      window.removeEventListener("scroll", closeOnViewportChange, true);
    };
  }, [openMenu]);

  const classNames = useMemo(
    () => new Map(classes.map((schoolClass) => [schoolClass.id, schoolClass.name])),
    [classes],
  );

  const visibleAnnouncements = useMemo(() => {
    const query = search.trim().toLowerCase();

    return announcements.filter((announcement) => {
      const matchesSearch =
        announcement.title.toLowerCase().includes(query) ||
        announcement.message.toLowerCase().includes(query);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "published" && Boolean(announcement.published_at)) ||
        (statusFilter === "drafts" && !announcement.published_at);
      const matchesClass =
        classFilter === "all" || announcement.class_ids.includes(classFilter);

      return matchesSearch && matchesStatus && matchesClass;
    });
  }, [announcements, classFilter, search, statusFilter]);

  function closeDialog() {
    if (working) return;
    setDialog(null);
    setSelected(null);
    setPublishRequest(null);
    setPublishError("");
    setFormNotice("");
    setError("");
  }

  function openCreate() {
    setSelected(null);
    setForm(EMPTY_FORM);
    setFormNotice("");
    setError("");
    setDialog("editor");
  }

  function openEdit(announcement: TeacherAnnouncement) {
    if (announcement.published_at) return;

    const currentlyAssignedIds = new Set(classes.map((schoolClass) => schoolClass.id));
    const eligibleTargets = announcement.class_ids.filter((id) =>
      currentlyAssignedIds.has(id),
    );

    setSelected(announcement);
    setForm({
      title: announcement.title,
      message: announcement.message,
      class_ids: eligibleTargets,
    });
    setFormNotice(
      eligibleTargets.length < announcement.class_ids.length
        ? "Some previous targets are no longer assigned to you and were removed from this draft."
        : "",
    );
    setError("");
    setDialog("editor");
  }

  function openDelete(announcement: TeacherAnnouncement) {
    setSelected(announcement);
    setError("");
    setOpenMenu(null);
    setDialog("delete");
  }

  function toggleClass(classId: string) {
    setForm((current) => ({
      ...current,
      class_ids: current.class_ids.includes(classId)
        ? current.class_ids.filter((id) => id !== classId)
        : [...current.class_ids, classId],
    }));
  }

  function announcementInput(): TeacherAnnouncementInput | null {
    const title = form.title.trim();
    const message = form.message.trim();

    if (!title || !message) {
      setError("Title and message are required.");
      return null;
    }
    if (form.class_ids.length === 0) {
      setError("Select at least one assigned class.");
      return null;
    }

    return {
      title,
      message,
      audience: "CLASSES",
      class_ids: [...form.class_ids],
    };
  }

  async function saveDraft() {
    const input = announcementInput();
    if (!input || working) return;

    setWorking(true);
    setError("");
    try {
      if (selected) {
        await updateTeacherAnnouncementDraft(selected.id, input);
      } else {
        await createTeacherAnnouncementDraft(input);
      }

      setDialog(null);
      setSelected(null);
      setNotice(selected ? "Draft updated successfully." : "Draft saved successfully.");
      await loadAnnouncements();
    } catch (saveError) {
      setError(errorMessage(saveError, "Unable to save this announcement."));
    } finally {
      setWorking(false);
    }
  }

  function requestPublish() {
    const input = announcementInput();
    if (!input) return;

    setPublishRequest({ announcement: input, existingId: selected?.id ?? null });
    setPublishError("");
    setDialog("publish");
  }

  async function confirmPublish() {
    if (!publishRequest || working) return;

    setWorking(true);
    setPublishError("");
    setError("");

    let announcementId = publishRequest.existingId;
    let draftSaved = false;
    try {
      if (announcementId) {
        await updateTeacherAnnouncementDraft(
          announcementId,
          publishRequest.announcement,
        );
        draftSaved = true;
      } else {
        const created = await createTeacherAnnouncementDraft(
          publishRequest.announcement,
        );
        announcementId = created.id;
        draftSaved = true;
      }

      await publishTeacherAnnouncement(announcementId);
      setDialog(null);
      setSelected(null);
      setPublishRequest(null);
      setNotice("Announcement published successfully.");
      await loadAnnouncements();
    } catch (publishFailure) {
      if (draftSaved) {
        setDialog(null);
        setSelected(null);
        setPublishRequest(null);
        setNotice(
          `Draft saved, but publishing failed: ${errorMessage(
            publishFailure,
            "Please try publishing the saved draft again.",
          )}`,
        );
        await loadAnnouncements();
      } else {
        setPublishError(
          errorMessage(publishFailure, "Unable to save the announcement draft."),
        );
      }
    } finally {
      setWorking(false);
    }
  }

  async function confirmDelete() {
    if (!selected || working) return;

    setWorking(true);
    setError("");
    try {
      await deleteTeacherAnnouncement(selected.id);
      setDialog(null);
      setNotice("Announcement deleted successfully.");
      setSelected(null);
      await loadAnnouncements();
    } catch (deleteError) {
      setError(errorMessage(deleteError, "Unable to delete this announcement."));
    } finally {
      setWorking(false);
    }
  }

  function toggleMenu(
    event: ReactMouseEvent<HTMLButtonElement>,
    announcement: TeacherAnnouncement,
  ) {
    if (openMenu?.announcement.id === announcement.id) {
      setOpenMenu(null);
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const menuWidth = Math.min(168, window.innerWidth - 16);
    const menuHeight = 92;
    const left = Math.max(
      8,
      Math.min(bounds.right - menuWidth, window.innerWidth - menuWidth - 8),
    );
    const below = bounds.bottom + 4;
    const top = below + menuHeight <= window.innerHeight - 8
      ? below
      : Math.max(8, bounds.top - menuHeight - 4);

    setOpenMenu({ announcement, left, top });
  }

  return (
    <main className="teacher-announcements">
      <header className="teacher-announcements__header">
        <div className="teacher-announcements__title-row">
          <span className="teacher-announcements__heading-icon">
            <Megaphone size={21} aria-hidden="true" />
          </span>
          <div>
            <h1>Announcements</h1>
            <p>Create and manage announcements for your assigned classes.</p>
          </div>
        </div>

        <button
          type="button"
          className="teacher-announcements__primary"
          onClick={openCreate}
          disabled={classesLoading || classes.length === 0}
          title={classes.length === 0 ? "No assigned classes are available" : undefined}
        >
          New Announcement
        </button>
      </header>

      {notice && (
        <div className="teacher-announcements__notice" role="status">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            aria-label="Dismiss message"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {error && !dialog && (
        <p className="teacher-announcements__state teacher-announcements__error" role="alert">
          {error}
        </p>
      )}
      {classesError && (
        <p className="teacher-announcements__state teacher-announcements__error" role="alert">
          Assigned classes could not be loaded: {classesError}{" "}
          <button type="button" onClick={() => void loadAssignedClasses()}>
            Try again
          </button>
        </p>
      )}

      <section className="teacher-announcements__panel" aria-label="Announcements management">
        <div className="teacher-announcements__toolbar">
          <div className="teacher-announcements__filters" aria-label="Filter announcements">
            {([
              ["all", "All"],
              ["published", "Published"],
              ["drafts", "Drafts"],
            ] as const).map(([filter, label]) => (
              <button
                key={filter}
                type="button"
                className="teacher-announcements__filter"
                aria-pressed={statusFilter === filter}
                onClick={() => setStatusFilter(filter)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="teacher-announcements__controls">
            <label className="teacher-announcements__search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search announcements..."
                aria-label="Search announcements"
              />
            </label>
            <select
              value={classFilter}
              onChange={(event) => setClassFilter(event.target.value)}
              aria-label="Filter by assigned class"
            >
              <option value="all">All assigned classes</option>
              {classes.map((schoolClass) => (
                <option key={schoolClass.id} value={schoolClass.id}>
                  {schoolClass.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="teacher-announcements__table-scroll">
          <table className="teacher-announcements__table">
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Classes</th>
                <th scope="col">Status</th>
                <th scope="col">Date</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="teacher-announcements__empty" role="status">
                    Loading announcements…
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={5} className="teacher-announcements__empty">
                    <span role="alert">{error}</span>
                    <button type="button" onClick={() => void loadAnnouncements()}>
                      Try again
                    </button>
                  </td>
                </tr>
              ) : visibleAnnouncements.length === 0 ? (
                <tr>
                  <td colSpan={5} className="teacher-announcements__empty" role="status">
                    No announcements match these filters.
                  </td>
                </tr>
              ) : (
                visibleAnnouncements.map((announcement) => {
                  const targetNames = announcement.class_ids.map(
                    (id) => classNames.get(id) ?? "Assigned class",
                  );
                  const published = Boolean(announcement.published_at);

                  return (
                    <tr key={announcement.id}>
                      <td className="teacher-announcements__title-cell">
                        <strong>{announcement.title}</strong>
                        <span>{messagePreview(announcement.message)}</span>
                      </td>
                      <td className="teacher-announcements__classes-cell">
                        {targetNames.length > 0 ? targetNames.join(", ") : "—"}
                      </td>
                      <td>
                        <span
                          className={`teacher-announcements__badge ${
                            published
                              ? "teacher-announcements__badge--published"
                              : "teacher-announcements__badge--draft"
                          }`}
                        >
                          {published ? "Published" : "Draft"}
                        </span>
                      </td>
                      <td>
                        <time dateTime={announcement.published_at ?? announcement.created_at}>
                          {dateLabel(announcement.published_at ?? announcement.created_at)}
                        </time>
                      </td>
                      <td className="teacher-announcements__actions-cell">
                        <button
                          type="button"
                          className="teacher-announcements__action-button"
                          title="Announcement actions"
                          aria-label={`Actions for ${announcement.title}`}
                          aria-haspopup="menu"
                          aria-expanded={openMenu?.announcement.id === announcement.id}
                          onClick={(event) => toggleMenu(event, announcement)}
                        >
                          <MoreHorizontal size={20} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <footer className="teacher-announcements__footer">
          Showing {visibleAnnouncements.length} announcement{visibleAnnouncements.length === 1 ? "" : "s"}
        </footer>
      </section>

      {openMenu && createPortal(
        <div
          className="teacher-announcements__menu"
          role="menu"
          ref={menuRef}
          style={{ left: openMenu.left, top: openMenu.top }}
        >
          {!openMenu.announcement.published_at && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const announcement = openMenu.announcement;
                setOpenMenu(null);
                openEdit(announcement);
              }}
            >
              Edit
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="teacher-announcements__menu-danger"
            onClick={() => openDelete(openMenu.announcement)}
          >
            Delete
          </button>
        </div>,
        document.body,
      )}

      {dialog === "editor" && (
        <div
          className="teacher-announcements__backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <section
            className="teacher-announcements__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-announcement-editor-title"
          >
            <div className="teacher-announcements__dialog-heading">
              <div>
                <h2 id="teacher-announcement-editor-title">
                  {selected ? "Edit Announcement" : "New Announcement"}
                </h2>
                <p>Choose one or more classes currently assigned to you.</p>
              </div>
              <button type="button" onClick={closeDialog} disabled={working} aria-label="Close dialog">
                <X size={19} aria-hidden="true" />
              </button>
            </div>

            <form
              ref={formRef}
              onSubmit={(event) => {
                event.preventDefault();
                if (formIntentRef.current === "publish") requestPublish();
                else void saveDraft();
              }}
            >
              <label className="teacher-announcements__field">
                <span>Title</span>
                <input
                  type="text"
                  value={form.title}
                  maxLength={200}
                  required
                  onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                  placeholder="Enter announcement title"
                />
              </label>

              <label className="teacher-announcements__field">
                <span>Message</span>
                <textarea
                  value={form.message}
                  rows={5}
                  required
                  onChange={(event) => setForm((current) => ({ ...current, message: event.target.value }))}
                  placeholder="Write your announcement..."
                />
              </label>

              <fieldset className="teacher-announcements__class-picker">
                <legend>Target Classes</legend>
                {classesLoading ? (
                  <p role="status">Loading assigned classes…</p>
                ) : classesError ? (
                  <p className="teacher-announcements__inline-error" role="alert">
                    Assigned classes could not be loaded. Close this form and try again.
                  </p>
                ) : classes.length === 0 ? (
                  <p>No classes are assigned to you for the active period.</p>
                ) : (
                  <div className="teacher-announcements__class-options">
                    {classes.map((schoolClass) => (
                      <label key={schoolClass.id}>
                        <input
                          type="checkbox"
                          checked={form.class_ids.includes(schoolClass.id)}
                          onChange={() => toggleClass(schoolClass.id)}
                        />
                        <span>{schoolClass.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>

              {formNotice && (
                <p className="teacher-announcements__inline-notice" role="status">
                  {formNotice}
                </p>
              )}
              {error && <p className="teacher-announcements__inline-error" role="alert">{error}</p>}

              <div className="teacher-announcements__dialog-actions">
                <button type="button" className="teacher-announcements__secondary" onClick={closeDialog} disabled={working}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="teacher-announcements__secondary"
                  disabled={working || classesLoading || classes.length === 0}
                  onClick={() => { formIntentRef.current = "draft"; }}
                >
                  {working ? "Saving…" : "Save as Draft"}
                </button>
                <button
                  type="submit"
                  className="teacher-announcements__primary"
                  disabled={working || classesLoading || classes.length === 0}
                  onClick={() => { formIntentRef.current = "publish"; }}
                >
                  Publish Now
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {dialog === "publish" && publishRequest && (
        <div className="teacher-announcements__backdrop">
          <section
            className="teacher-announcements__confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-announcement-publish-title"
          >
            <h2 id="teacher-announcement-publish-title">Publish Announcement?</h2>
            <p>
              Publish “{publishRequest.announcement.title}” to the selected classes?
            </p>
            {publishError && <p className="teacher-announcements__inline-error" role="alert">{publishError}</p>}
            <div className="teacher-announcements__dialog-actions">
              <button type="button" className="teacher-announcements__secondary" onClick={() => setDialog("editor")} disabled={working}>
                Back to Edit
              </button>
              <button type="button" className="teacher-announcements__primary" onClick={() => void confirmPublish()} disabled={working}>
                {working ? "Publishing…" : "Confirm Publish"}
              </button>
            </div>
          </section>
        </div>
      )}

      {dialog === "delete" && selected && (
        <div
          className="teacher-announcements__backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <section
            className="teacher-announcements__confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-announcement-delete-title"
          >
            <h2 id="teacher-announcement-delete-title">Delete Announcement?</h2>
            <p>
              Delete “{selected.title}”? It will be removed from announcement management.
            </p>
            {error && <p className="teacher-announcements__inline-error" role="alert">{error}</p>}
            <div className="teacher-announcements__dialog-actions">
              <button type="button" className="teacher-announcements__secondary" onClick={closeDialog} disabled={working}>
                Cancel
              </button>
              <button type="button" className="teacher-announcements__danger" onClick={() => void confirmDelete()} disabled={working}>
                {working ? "Deleting…" : "Delete Announcement"}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

export default TeacherAnnouncements;
