import { useRef, useState } from "react";
import {
  Camera, CheckCircle2, Circle, LockKeyhole, Mail,
  MapPin, PenLine, Phone, UserRound,
} from "lucide-react";
import TeacherPersonalInformation from "../../components/teacher/TeacherPersonalInformation";
import TeacherSignaturePanel from "../../components/teacher/TeacherSignaturePanel";
import TeacherSecurityPanel from "../../components/teacher/TeacherSecurityPanel";
import {
  deleteMedia, uploadMedia, validateImage,
} from "../../services/mediaService.ts";
import useTeacherProfile from "./useTeacherProfile";
import "./TeacherProfile.css";

const tabs = [
  { id: "personal", label: "Personal Information", icon: UserRound },
  { id: "signature", label: "Signature", icon: PenLine },
  { id: "security", label: "Security", icon: LockKeyhole },
] as const;

type Tab = typeof tabs[number]["id"];

export default function TeacherProfile() {
  const {
    profile, setProfile, school, media, refreshMedia,
    loading, loadError, reload,
  } = useTeacherProfile();
  const [tab, setTab] = useState<Tab>("personal");
  const [pictureBusy, setPictureBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const pictureInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  async function changePicture(file?: File) {
    if (submitting.current) return;
    setError("");
    setSuccess("");
    if (file) {
      const validation = validateImage(file);
      if (validation) {
        setError(validation);
        return;
      }
    }
    submitting.current = true;
    setPictureBusy(true);
    try {
      if (file) await uploadMedia("profile-picture", file);
      else await deleteMedia("profile-picture");
      setSuccess(file ? "Profile picture updated." : "Profile picture removed.");
      try {
        await refreshMedia("profile-picture");
        window.dispatchEvent(new window.Event("blueprint:profile-picture-updated"));
      } catch {
        setError("Picture change saved, but the preview could not be refreshed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update profile picture.");
    } finally {
      submitting.current = false;
      setPictureBusy(false);
    }
  }

  if (loading) {
    return (
      <main className="teacher-profile" aria-busy="true">
        <p role="status">Loading your profile…</p>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="teacher-profile">
        <h1>My Profile</h1>
        <p role="alert">{loadError || "Unable to load your profile."}</p>
        <button type="button" onClick={reload}>Retry</button>
      </main>
    );
  }

  const checklist = [
    { label: "Personal information", complete: Boolean(profile.full_name.trim()) },
    { label: "Contact details", complete: Boolean(profile.email && profile.phone) },
    { label: "Profile picture", complete: Boolean(media["profile-picture"]) },
    { label: "Signature", complete: Boolean(media.signature) },
  ];
  const percentage = Math.round(
    checklist.filter((item) => item.complete).length / checklist.length * 100,
  );

  const signaturePanel = (
    <TeacherSignaturePanel
      signatureSrc={media.signature}
      onChanged={() => refreshMedia("signature")}
    />
  );

  return (
    <main className="teacher-profile">
      <header className="teacher-profile-heading">
        <h1><UserRound size={25} /> My Profile</h1>
        <p>View and manage your personal information, signature and account settings.</p>
      </header>

      {loadError && (
        <div className="teacher-profile-message error" role="alert">
          {loadError} <button type="button" onClick={reload}>Retry loading</button>
        </div>
      )}
      {error && <div className="teacher-profile-message error" role="alert">{error}</div>}
      {success && <div className="teacher-profile-message success" role="status">{success}</div>}

      <section className="teacher-profile-hero" aria-label="Profile summary">
        <div className="teacher-profile-avatar">
          {media["profile-picture"]
            ? <img src={media["profile-picture"]} alt={`${profile.full_name}'s profile`} />
            : <div className="teacher-profile-avatar-placeholder"><UserRound size={48} /></div>}
          <button
            type="button"
            aria-label="Upload or update profile picture"
            disabled={pictureBusy}
            onClick={() => pictureInput.current?.click()}
          >
            <Camera size={18} />
          </button>
          <input
            ref={pictureInput}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={pictureBusy}
            aria-label="Choose profile picture"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void changePicture(file);
            }}
          />
        </div>

        <div className="teacher-profile-identity">
          <h2>{profile.full_name}</h2>
          <span className="teacher-profile-badge">Teacher</span>
          <div className="teacher-profile-contact">
            <span><Mail size={16} /> {profile.email}</span>
            <span><Phone size={16} /> {profile.phone || "Not recorded"}</span>
            <span><MapPin size={16} /> {school?.name || "School information unavailable"}</span>
          </div>
          {media["profile-picture"] && (
            <div className="teacher-profile-actions">
              <button
                type="button"
                disabled={pictureBusy}
                onClick={() => void changePicture()}
              >
                Remove profile picture
              </button>
            </div>
          )}
        </div>

        <div className="teacher-profile-employment-summary">
          <p>Staff ID<br /><strong>{profile.employee_number || "Not recorded"}</strong></p>
          <p>Employment date<br /><strong>Not recorded</strong></p>
          <span className={`teacher-profile-badge ${profile.is_active ? "active" : "inactive"}`}>
            {profile.is_active ? "Active" : "Inactive"}
          </span>
        </div>
      </section>

      <div className="teacher-profile-tabs" role="tablist" aria-label="Profile sections">
        {tabs.map(({ id, label, icon: Icon }, index) => (
          <button
            key={id}
            id={`teacher-profile-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="teacher-profile-tabpanel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(event) => {
              let target = index;
              if (event.key === "ArrowRight") target = (index + 1) % tabs.length;
              else if (event.key === "ArrowLeft") target = (index + tabs.length - 1) % tabs.length;
              else if (event.key === "Home") target = 0;
              else if (event.key === "End") target = tabs.length - 1;
              else return;
              event.preventDefault();
              setTab(tabs[target].id);
              document.getElementById(`teacher-profile-tab-${tabs[target].id}`)?.focus();
            }}
          >
            <Icon size={17} /> {label}
          </button>
        ))}
      </div>

      <div className="teacher-profile-grid">
        <div
          id="teacher-profile-tabpanel"
          role="tabpanel"
          aria-labelledby={`teacher-profile-tab-${tab}`}
        >
          {tab === "personal" && (
            <TeacherPersonalInformation profile={profile} onSaved={setProfile} />
          )}
          {tab === "signature" && signaturePanel}
          {tab === "security" && <TeacherSecurityPanel />}
        </div>

        <aside aria-label="Profile completion and signature">
          {tab === "personal" && signaturePanel}
          <section className="teacher-profile-panel">
            <div className="teacher-profile-completion">
              <div
                className="teacher-profile-progress"
                role="progressbar"
                aria-label="Profile completion"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percentage}
                style={{
                  background: `conic-gradient(#13cf59 ${percentage}%, #18415d 0)`,
                }}
              >
                <strong>{percentage}%</strong>
              </div>
              <div>
                <h2>Profile Completion</h2>
                <p>{percentage === 100 ? "Your profile is complete." : "Complete your profile."}</p>
                <ul className="teacher-profile-checklist">
                  {checklist.map((item) => (
                    <li key={item.label} className={item.complete ? "complete" : ""}>
                      {item.complete ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                      {item.label}
                    </li>
                  ))}
                </ul>
                {loadError && (
                  <p className="teacher-profile-help">
                    Completion reflects currently available data.
                  </p>
                )}
              </div>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
