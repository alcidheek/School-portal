import { useRef, useState, type FormEvent } from "react";
import { LockKeyhole } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  changeTeacherPassword,
  strongPasswordError,
} from "../../services/teacherProfileService.ts";
import { clearSession } from "../../services/authSession.ts";

export default function TeacherSecurityPanel() {
  const navigate = useNavigate();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
	  event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");

    try {
      if (!currentPassword) {
        throw new Error("Enter your current password.");
      }
      const policyError = strongPasswordError(newPassword);
      if (policyError) throw new Error(policyError);
      if (newPassword !== confirmation) {
        throw new Error("New passwords do not match.");
      }

      const result = await changeTeacherPassword(
        currentPassword, newPassword, confirmation,
      );
      clearSession();
      navigate("/", {
        replace: true,
        state: { message: result.message },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to change password.");
    } finally {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="teacher-profile-panel" aria-labelledby="teacher-security-title">
      <div className="teacher-profile-panel-heading">
        <div>
          <h2 id="teacher-security-title"><LockKeyhole size={21} /> Security</h2>
          <p>Change your password securely. You will need to sign in again.</p>
        </div>
      </div>

      <form onSubmit={(event) => void submit(event)}>
        <div className="teacher-profile-fields">
          <label className="teacher-profile-field">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              required
              disabled={busy}
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          <label className="teacher-profile-field">
            New password
            <input
              type="password"
              autoComplete="new-password"
              required
              disabled={busy}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </label>
          <label className="teacher-profile-field">
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              required
              disabled={busy}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
        </div>
        <p className="teacher-profile-help">
          Use at least 12 characters with uppercase, lowercase, a number
          and a symbol. Maximum 72 bytes.
        </p>
        <div className="teacher-profile-actions">
          <button type="submit" disabled={busy}>
            {busy ? "Updating…" : "Update Password"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}
