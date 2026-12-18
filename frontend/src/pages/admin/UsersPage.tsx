
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  GraduationCap,
  ShieldCheck,
  UserRoundPlus,
  UsersRound,
  Search,
  Plus,
  MoreHorizontal,
} from "lucide-react";

import { deleteUser, getUsers, getUserDetails, updateUser, type AdminUser, type AdminUserDetails } from "../../services/adminService";
import { GUARDIAN_RELATIONSHIPS, STUDENT_GENDERS, normalizeStudentProfileForm, studentToday } from "../../services/studentProfileForm";
import "./UsersPage.css";

const PAGE_SIZE = 5;

function UsersPage() {
  const navigate = useNavigate();

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState<{ user: AdminUser; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [dialogUser, setDialogUser] = useState<AdminUserDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const editFormRef = useRef<HTMLFormElement>(null);

  async function openEdit(user: AdminUser) {
    setOpenMenu(null);
    setDetailsLoading(true);
    setFormError("");
    try {
      const details = await getUserDetails(user.id);
      setDialogUser(details);
      setDialog("edit");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Unable to load user details.");
    } finally {
      setDetailsLoading(false);
    }
  }

  async function refreshUsers() {
    const data = await getUsers();
    setUsers(data);
    setCurrentPage((page) => Math.min(page, Math.max(1, Math.ceil(data.length / PAGE_SIZE))));
  }

  useEffect(() => {
    if (!openMenu) return;
    const outside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpenMenu(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpenMenu(null); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
  }, [openMenu]);

  useEffect(() => {
    let active = true;

    getUsers()
      .then((data) => {
        if (active) setUsers(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load users"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const counts = {
    total: users.length,
    students: users.filter((u) => u.role === "STUDENT").length,
    teachers: users.filter((u) => u.role === "TEACHER").length,
    admins: users.filter((u) => u.role === "ADMIN").length,
  };

  const stats = [
    { label: "Total Users", value: counts.total, icon: UsersRound, color: "blue" },
    { label: "Students", value: counts.students, icon: GraduationCap, color: "green" },
    { label: "Teachers", value: counts.teachers, icon: UserRoundPlus, color: "purple" },
    { label: "Administrators", value: counts.admins, icon: ShieldCheck, color: "orange" },
  ];

  const filteredUsers = users.filter((user) => {
    const term = search.trim().toLowerCase();

    const matchesSearch = [
      user.full_name,
      user.email,
      user.admission_number,
      user.employee_number,
      user.phone,
    ].some((value) => value?.toLowerCase().includes(term));

    const matchesRole = !roleFilter || user.role === roleFilter;

    const matchesStatus =
      !statusFilter ||
      (statusFilter === "ACTIVE" && user.is_active) ||
      (statusFilter === "INACTIVE" && !user.is_active);

    return matchesSearch && matchesRole && matchesStatus;
  });

  const totalPages = Math.ceil(filteredUsers.length / PAGE_SIZE);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const paginatedUsers = filteredUsers.slice(
    startIndex,
    startIndex + PAGE_SIZE
  );

  const pageIds = paginatedUsers.map((user) => user.id);
  const allPageSelected =
    pageIds.length > 0 &&
    pageIds.every((id) => selectedUsers.includes(id));

  function toggleUser(id: string) {
    setSelectedUsers((current) =>
      current.includes(id)
        ? current.filter((userId) => userId !== id)
        : [...current, id]
    );
  }

  function togglePageSelection(checked: boolean) {
    setSelectedUsers((current) =>
      checked
        ? [...new Set([...current, ...pageIds])]
        : current.filter((id) => !pageIds.includes(id))
    );
  }

  function clearFilters() {
    setSearch("");
    setRoleFilter("");
    setStatusFilter("");
    setCurrentPage(1);
    setSelectedUsers([]);
  }

  function getInitials(name: string) {
    return name.trim().split(/\s+/).slice(0, 2)
      .map((part) => part[0]).join("").toUpperCase();
  }

  function formatDate(date: string) {
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime())
      ? "—"
      : parsed.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  }

  return (
    <main className="users-content">
      <header className="users-heading">
        <div className="users-heading-content">
          <h1>Users</h1>
          <p>
            Manage all students, teachers and staff accounts
            in your school.
          </p>
        </div>

        <UsersRound
          className="users-heading-icon"
          size={130}
          strokeWidth={1.2}
          aria-hidden="true"
        />
      </header>

      <section className="user-stats" aria-label="User statistics">
        {stats.map(({ label, value, icon: Icon, color }) => (
          <div className="user-stat-card" key={label}>
            <div className={`user-stat-icon ${color}`}>
              <Icon size={25} aria-hidden="true" />
            </div>
            <div>
              <p>{label}</p>
              <h3>{loading || error ? "—" : value}</h3>
              <small>Registered accounts</small>
            </div>
          </div>
        ))}
      </section>

      <section className="users-management-panel">
        <div className="users-panel-heading">
          <div>
            <h2>All Users</h2>
            <p>View and manage registered accounts</p>
          </div>
        </div>

        <div className="users-toolbar">
          <label className="users-search-box">
            <Search size={19} aria-hidden="true" />
            <input
              type="search"
              className="users-search"
              placeholder="Search by name, email or ID..."
              aria-label="Search users"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setCurrentPage(1);
              }}
            />
          </label>

          <label className="users-filter-group">
            <span>Role</span>
            <select
              className="users-filter"
              value={roleFilter}
              onChange={(event) => {
                setRoleFilter(event.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Roles</option>
              <option value="STUDENT">Students</option>
              <option value="TEACHER">Teachers</option>
              <option value="ADMIN">Administrators</option>
            </select>
          </label>

          <label className="users-filter-group">
            <span>Status</span>
            <select
              className="users-filter"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Status</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </label>

          <label className="users-filter-group">
            <span>Class</span>
            <select
              className="users-filter"
              disabled
              title="Class filtering will be available after enrollment integration"
            >
              <option>All Classes</option>
            </select>
          </label>

          <button
            type="button"
            className="clear-filters-button"
            onClick={clearFilters}
          >
            Clear Filters
          </button>

          <button
            type="button"
            className="add-user-button"
            onClick={() => navigate("/admin/users/new")}
          >
            <Plus size={18} aria-hidden="true" />
            Add User
          </button>
        </div>

        <div className="users-table-container">
          <table className="users-table">
            <thead>
              <tr>
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label="Select all users on this page"
                    checked={allPageSelected}
                    disabled={!pageIds.length}
                    onChange={(event) =>
                      togglePageSelection(event.target.checked)
                    }
                  />
                </th>
                <th scope="col">Name</th>
                <th scope="col">ID Number</th>
                <th scope="col">Role</th>
                <th scope="col">Class</th>
                <th scope="col">Status</th>
                <th scope="col">Date Created</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>

            <tbody>
              {loading || error || filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-users" role="status">
                    {loading
                      ? "Loading users..."
                      : error || "No users found."}
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${user.full_name}`}
                        checked={selectedUsers.includes(user.id)}
                        onChange={() => toggleUser(user.id)}
                      />
                    </td>

                    <td>
                      <div className="user-identity">
                        <div className="user-avatar">
                          {getInitials(user.full_name)}
                        </div>

                        <div className="user-identity-details">
                          <strong>{user.full_name}</strong>
                          <span>{user.email}</span>
                        </div>
                      </div>
                    </td>

                    <td>
                      {user.admission_number ||
                        user.employee_number ||
                        "—"}
                    </td>

                    <td>
                      <span
                        className={`user-role role-${user.role.toLowerCase()}`}
                      >
                        {user.role === "ADMIN"
                          ? "Admin"
                          : user.role === "STUDENT"
                            ? "Student"
                            : "Teacher"}
                      </span>
                    </td>

                    <td>—</td>

                    <td>
                      <span
                        className={`user-status ${
                          user.is_active ? "active" : "inactive"
                        }`}
                      >
                        <span className="status-dot" />
                        {user.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>

                    <td>
                      {user.created_at
                        ? formatDate(user.created_at)
                        : "—"}
                    </td>

                    <td>
                      <button
                        type="button"
                        className="user-action-button"
                        title="User actions"
                        aria-label={`Actions for ${user.full_name}`}
                        aria-haspopup="menu"
                        aria-expanded={openMenu?.user.id === user.id}
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          setOpenMenu({ user, x: rect.right, y: rect.bottom + 4 });
                        }}
                      >
                        <MoreHorizontal size={20} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {!loading && !error && filteredUsers.length > 0 && (
          <div className="users-pagination">
            <p>
              Showing {startIndex + 1}–
              {Math.min(
                startIndex + PAGE_SIZE,
                filteredUsers.length
              )}{" "}
              of {filteredUsers.length} users
            </p>

            <div className="pagination-buttons">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() =>
                  setCurrentPage((page) => page - 1)
                }
              >
                Previous
              </button>

              {Array.from({ length: totalPages }, (_, index) => (
                <button
                  type="button"
                  key={index + 1}
                  className={
                    currentPage === index + 1 ? "active-page" : ""
                  }
                  aria-current={
                    currentPage === index + 1 ? "page" : undefined
                  }
                  onClick={() => setCurrentPage(index + 1)}
                >
                  {index + 1}
                </button>
              ))}

              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() =>
                  setCurrentPage((page) => page + 1)
                }
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
      {notice && <div className="users-toast" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss message">×</button></div>}
      {openMenu && createPortal(
        <div className="user-actions-menu" role="menu" ref={menuRef} style={{ left: Math.min(openMenu.x - 170, window.innerWidth - 180), top: Math.min(openMenu.y, window.innerHeight - 100) }}>
          <button role="menuitem" disabled={detailsLoading} onClick={() => void openEdit(openMenu.user)}>Edit User</button>
          <button role="menuitem" className="danger" onClick={() => { setDialogUser(openMenu.user); setDialog("delete"); setFormError(""); setOpenMenu(null); }}>Delete User</button>
        </div>, document.body
      )}
      {dialog && dialogUser && createPortal(
        <div className="user-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDialog(null); }}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="user-dialog-title">
            {dialog === "edit" ? <>
              <h2 id="user-dialog-title">Edit User</h2>
              <form ref={editFormRef} onSubmit={async (event) => {
                event.preventDefault(); if (saving || !dialogUser) return;
                const data = new FormData(event.currentTarget);
                const full_name = String(data.get("full_name") ?? "").trim();
                const email = String(data.get("email") ?? "").trim();
                const phone = String(data.get("phone") ?? "").trim();
                const guardian_name = String(data.get("guardian_name") ?? "").trim();
                const guardian_phone = String(data.get("guardian_phone") ?? "").trim();
                const validPhone = (value: string) => value.length <= 20 && /^\+?[0-9 ()-]+$/.test(value) && (value.match(/[0-9]/g)?.length ?? 0) >= 7 && (value.match(/[0-9]/g)?.length ?? 0) <= 15;
                if (!full_name || full_name.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validPhone(phone) || (dialogUser.role === "STUDENT" && (!guardian_name || guardian_name.length > 255 || !validPhone(guardian_phone)))) { setFormError("Enter a valid name, email, phone number, and required student guardian details."); return; }
                setSaving(true); setFormError("");
                try {
                  const profile = dialogUser.role === "STUDENT" ? normalizeStudentProfileForm({
                    date_of_birth: String(data.get("date_of_birth") ?? ""),
                    gender: String(data.get("gender") ?? ""),
                    home_address: String(data.get("home_address") ?? ""),
                    guardian_relationship: String(data.get("guardian_relationship") ?? ""),
                    guardian_email: String(data.get("guardian_email") ?? ""),
                  }, false) : {};
                  await updateUser(dialogUser.id, { ...profile, full_name, email, phone, is_active: data.get("is_active") === "on", ...(dialogUser.role === "STUDENT" ? { guardian_name, guardian_phone } : {}) }); await refreshUsers(); setDialog(null); setNotice("User updated successfully."); }
                catch (err) { setFormError(err instanceof Error ? err.message : "Failed to update user."); }
                finally { setSaving(false); }
              }}>
                <label>Full name<input name="full_name" required maxLength={255} defaultValue={dialogUser.full_name} /></label>
                <label>Email<input name="email" type="email" required defaultValue={dialogUser.email} /></label>
                <label>Phone<input name="phone" required maxLength={20} defaultValue={dialogUser.phone} /></label>
                {dialogUser.role === "STUDENT" && <><label>Guardian name<input name="guardian_name" required maxLength={255} defaultValue={dialogUser.guardian_name ?? ""} /></label><label>Guardian phone<input name="guardian_phone" required maxLength={20} defaultValue={dialogUser.guardian_phone ?? ""} /></label></>}
                {dialogUser.role === "STUDENT" && <>
                  <h3>Student personal information</h3>
                  <label>Date of birth<input name="date_of_birth" type="date" max={studentToday()} defaultValue={dialogUser.date_of_birth?.slice(0, 10) ?? ""} /></label>
                  <label>Gender<select name="gender" defaultValue={dialogUser.gender ?? ""}><option value="">Select gender</option>{STUDENT_GENDERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label>Home address<textarea name="home_address" maxLength={2000} rows={3} defaultValue={dialogUser.home_address ?? ""} /></label>
                  <label>Guardian relationship<select name="guardian_relationship" defaultValue={dialogUser.guardian_relationship ?? ""}><option value="">Select relationship</option>{GUARDIAN_RELATIONSHIPS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label>Guardian email<input name="guardian_email" type="email" maxLength={255} defaultValue={dialogUser.guardian_email ?? ""} /></label>
                </>}
                <label className="user-active-field"><input name="is_active" type="checkbox" defaultChecked={dialogUser.is_active} /> Active account</label>
                {formError && <p className="user-dialog-error" role="alert">{formError}</p>}
                <div className="user-dialog-actions"><button type="button" disabled={saving} onClick={() => setDialog(null)}>Cancel</button><button className="primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></div>
              </form>
            </> : <>
              <h2 id="user-dialog-title">Delete User</h2>
              <p>Are you sure you want to delete <strong>{dialogUser.full_name}</strong>? This cannot be undone.</p>
              {formError && <p className="user-dialog-error" role="alert">{formError}</p>}
              <div className="user-dialog-actions"><button disabled={saving} onClick={() => setDialog(null)}>Cancel</button><button className="danger-button" disabled={saving} onClick={async () => { if (saving) return; setSaving(true); setFormError(""); try { await deleteUser(dialogUser.id); await refreshUsers(); setSelectedUsers((ids) => ids.filter((id) => id !== dialogUser.id)); setDialog(null); setNotice("User deleted successfully."); } catch (err) { setFormError(err instanceof Error ? err.message : "Failed to delete user."); } finally { setSaving(false); } }}>{saving ? "Deleting…" : "Delete user"}</button></div>
            </>}
          </section>
        </div>, document.body
      )}
    </main>
  );
}

export default UsersPage;
