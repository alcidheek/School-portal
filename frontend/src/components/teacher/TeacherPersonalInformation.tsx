import { useRef, useState, type FormEvent } from "react";
import { BriefcaseBusiness, Pencil, UserRound } from "lucide-react";
import {
  getTeacherProfile,
  updateTeacherProfile,
  type TeacherProfile,
} from "../../services/teacherProfileService.ts";

type Props = {
  profile: TeacherProfile;
  onSaved: (profile: TeacherProfile) => void;
};

function ReadOnlyField({ label, value }: {
  label: string;
  value?: string | null;
}) {
  return (
    <div className="teacher-profile-field">
      <span>{label}</span>
      <span className="teacher-profile-field-value">
        {value || "Not recorded"}
      </span>
    </div>
  );
}

export default function TeacherPersonalInformation({ profile, onSaved }: Props) {
  const submitting = useRef(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function startEditing() {
    setName(profile.full_name);
    setPhone(profile.phone);
    setError("");
    setSuccess("");
    setEditing(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError("");
    setSuccess("");

    if (!name.trim() || Array.from(name.trim()).length > 255) {
      setError("Enter a name of 1 to 255 characters.");
      return;
    }
    const digits = phone.replace(/\D/g, "");
    if (!/^\+?[\d ()-]+$/.test(phone.trim()) ||
        digits.length < 7 || digits.length > 15 || phone.trim().length > 20) {
      setError("Enter a valid phone number with 7 to 15 digits.");
      return;
    }

    submitting.current = true;
    setBusy(true);
    try {
      await updateTeacherProfile({
        full_name: name.trim(),
        phone: phone.trim(),
      });
      setSuccess("Personal information saved.");
      setEditing(false);
      try {
        onSaved(await getTeacherProfile());
      } catch {
        setError("Changes saved, but profile details could not be refreshed. Reload the page.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save your profile.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="teacher-profile-panel" aria-labelledby="teacher-personal-title">
      <div className="teacher-profile-panel-heading">
        <div>
          <h2 id="teacher-personal-title"><UserRound size={21} /> Personal Information</h2>
          <p>Your basic details and contact information.</p>
        </div>
        {!editing && (
          <button type="button" onClick={startEditing}>
            <Pencil size={15} /> Edit Profile
          </button>
        )}
      </div>

      <form onSubmit={(event) => void save(event)}>
        <div className="teacher-profile-fields">
          {editing ? (
            <label className="teacher-profile-field">
              Full name
              <input
                autoComplete="name"
                required
                value={name}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          ) : <ReadOnlyField label="Full name" value={profile.full_name} />}
          <ReadOnlyField label="Gender" />
          <ReadOnlyField label="Email address" value={profile.email} />
          {editing ? (
            <label className="teacher-profile-field">
              Phone number
              <input
                type="tel"
                autoComplete="tel"
                required
                value={phone}
                disabled={busy}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
          ) : <ReadOnlyField label="Phone number" value={profile.phone} />}
          <ReadOnlyField label="Date of birth" />
          <ReadOnlyField label="Residential address" />
        </div>

        {editing && (
          <div className="teacher-profile-actions">
            <button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save Changes"}
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        )}
      </form>

      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}

      <hr className="teacher-profile-divider" />
      <div className="teacher-profile-panel-heading">
        <h2><BriefcaseBusiness size={21} /> Employment Information</h2>
      </div>
      <div className="teacher-profile-fields">
        <ReadOnlyField label="Staff ID" value={profile.employee_number} />
        <ReadOnlyField label="Department" />
        <ReadOnlyField label="Role" value="Teacher" />
        <ReadOnlyField label="Employment date" />
        <ReadOnlyField
          label="Employment status"
          value={profile.is_active ? "Active" : "Inactive"}
        />
      </div>
    </section>
  );
}
