import { useEffect, useRef, useState, type FormEvent } from "react";
import { GraduationCap, LockKeyhole, UserRound, UsersRound } from "lucide-react";
import { useNavigate, useOutletContext } from "react-router-dom";
import type { StudentLayoutContext } from "../../components/student/StudentLayout";
import { changePassword, strongPasswordError } from "../../services/accountSecurityService";
import { clearSession } from "../../services/authSession";
import { getMediaObjectUrl, uploadMedia, validateImage } from "../../services/mediaService";
import {
  getStudentCurrentClass, getStudentPeriod,
  type StudentCurrentClass, type StudentPeriod,
} from "../../services/studentDashboardService";
import "./StudentProfile.css";

function display(value: string | null | undefined): string {
  return value?.trim() || "Not recorded";
}

function label(value: string | null | undefined): string {
  return value ? value.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Not recorded";
}

function Detail({ name, value }: { name: string; value: string }) {
  return <div className="student-profile__detail"><dt>{name}</dt><dd>{value}</dd></div>;
}

export default function StudentProfile() {
  const { profile, profileError, profileLoading } = useOutletContext<StudentLayoutContext>();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const pictureUrl = useRef<string | null>(null);
  const pictureSubmitting = useRef(false);
  const passwordSubmitting = useRef(false);
  const [picture, setPicture] = useState<string | null>(null);
  const [pictureBusy, setPictureBusy] = useState(false);
  const [pictureMessage, setPictureMessage] = useState("");
  const [pictureError, setPictureError] = useState("");
  const [currentClass, setCurrentClass] = useState<StudentCurrentClass | null>(null);
  const [period, setPeriod] = useState<StudentPeriod | null>(null);
  const [academicLoading, setAcademicLoading] = useState(true);
  const [academicError, setAcademicError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getStudentCurrentClass(controller.signal), getStudentPeriod(controller.signal)])
      .then(([studentClass, studentPeriod]) => {
        if (!controller.signal.aborted) {
          setCurrentClass(studentClass);
          setPeriod(studentPeriod);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setAcademicError("Academic information is unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setAcademicLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getMediaObjectUrl("profile-picture", controller.signal).then((url) => {
      if (controller.signal.aborted) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      pictureUrl.current = url;
      setPicture(url);
    }).catch(() => {
      if (!controller.signal.aborted) setPictureError("Unable to load your profile picture.");
    });
    return () => {
      controller.abort();
      if (pictureUrl.current) URL.revokeObjectURL(pictureUrl.current);
      pictureUrl.current = null;
    };
  }, []);

  async function changePicture(file: File) {
    if (pictureSubmitting.current) return;
    setPictureMessage("");
    const validation = validateImage(file);
    if (validation) { setPictureError(validation); return; }
    pictureSubmitting.current = true;
    setPictureBusy(true);
    setPictureError("");
    try {
      await uploadMedia("profile-picture", file);
      window.dispatchEvent(new window.Event("blueprint:profile-picture-updated"));
      setPictureMessage("Profile picture updated.");
      try {
        const url = await getMediaObjectUrl("profile-picture");
        if (pictureUrl.current) URL.revokeObjectURL(pictureUrl.current);
        pictureUrl.current = url;
        setPicture(url);
      } catch {
        setPictureError("Picture saved, but the preview could not be refreshed.");
      }
    } catch (error) {
      setPictureError(error instanceof Error ? error.message : "Unable to update your picture.");
    } finally {
      pictureSubmitting.current = false;
      setPictureBusy(false);
    }
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordSubmitting.current) return;
    passwordSubmitting.current = true;
    setPasswordBusy(true);
    setPasswordError("");
    try {
      if (!currentPassword) throw new Error("Enter your current password.");
      const policyError = strongPasswordError(newPassword);
      if (policyError) throw new Error(policyError);
      if (newPassword !== confirmation) throw new Error("New passwords do not match.");
      const result = await changePassword(currentPassword, newPassword, confirmation);
      clearSession();
      navigate("/", { replace: true, state: { message: result.message } });
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "Unable to change your password.");
    } finally {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      passwordSubmitting.current = false;
      setPasswordBusy(false);
    }
  }

  if (profileLoading) return <main className="student-profile" aria-busy="true"><p role="status">Loading your profile…</p></main>;
  if (!profile) return <main className="student-profile"><h1>My Profile</h1><p role="alert">{profileError || "Unable to load your profile."}</p></main>;

  const initials = profile.full_name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const academicValue = (value?: string | null) => academicLoading ? "Loading…" : academicError ? "Unavailable" : display(value);

  return (
    <main className="student-profile">
      <header className="student-profile__heading"><h1>My Profile</h1><p>View your personal and academic information.</p></header>
      <section className="student-profile__hero" aria-label="Profile summary">
        <div className="student-profile__avatar">{picture ? <img src={picture} alt="Your profile" /> : initials}</div>
        <div className="student-profile__identity">
          <h2>{profile.full_name}</h2>
          <p>{academicValue(currentClass?.class.name)} · {display(profile.admission_number)}</p>
          <button type="button" disabled={pictureBusy} onClick={() => input.current?.click()}>{pictureBusy ? "Uploading…" : "Change photo"}</button>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={pictureBusy} aria-label="Choose profile picture" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void changePicture(file);
          }} />
        </div>
        <span className="student-profile__status">{profile.is_active ? "Active" : "Inactive"}</span>
      </section>
      {pictureError && <p role="alert" className="student-profile__error">{pictureError}</p>}
      {pictureMessage && <p role="status" className="student-profile__success">{pictureMessage}</p>}
      <div className="student-profile__grid">
        <section className="student-profile__card"><h2><UserRound size={21} /> Personal Information</h2><dl>
          <Detail name="Full name" value={display(profile.full_name)} /><Detail name="Gender" value={label(profile.gender)} />
          <Detail name="Date of birth" value={display(profile.date_of_birth)} /><Detail name="Admission number" value={display(profile.admission_number)} />
          <Detail name="Email" value={display(profile.email)} /><Detail name="Phone number" value={display(profile.phone)} /><Detail name="Home address" value={display(profile.home_address)} />
        </dl><p className="student-profile__help">Contact the school administrator to update official records.</p></section>
        <section className="student-profile__card"><h2><GraduationCap size={21} /> Academic Information</h2>
          {academicError && <p role="alert" className="student-profile__error">{academicError}</p>}
          <dl><Detail name="Class" value={academicValue(currentClass?.class.name)} /><Detail name="Academic session" value={academicValue(period?.academic_session_name)} />
            <Detail name="Current term" value={academicLoading ? "Loading…" : academicError ? "Unavailable" : period ? label(period.term_name) : "Not recorded"} />
            <Detail name="Department" value="Unavailable" /></dl></section>
        <section className="student-profile__card"><h2><UsersRound size={21} /> Guardian Information</h2><dl>
          <Detail name="Guardian name" value={display(profile.guardian_name)} /><Detail name="Relationship" value={label(profile.guardian_relationship)} />
          <Detail name="Phone number" value={display(profile.guardian_phone)} /><Detail name="Email" value={display(profile.guardian_email)} />
        </dl></section>
        <section className="student-profile__card"><h2><LockKeyhole size={21} /> Account Security</h2>
          <div className="student-profile__password-row"><strong>Password</strong><span aria-hidden="true">••••••••</span><button type="button" onClick={() => { setShowPassword(!showPassword); setPasswordError(""); }} aria-expanded={showPassword}>{showPassword ? "Cancel" : "Change password"}</button></div>
          {showPassword && <form className="student-profile__password-form" onSubmit={(event) => void submitPassword(event)}>
            <label>Current password<input type="password" autoComplete="current-password" required disabled={passwordBusy} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
            <label>New password<input type="password" autoComplete="new-password" required disabled={passwordBusy} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
            <label>Confirm new password<input type="password" autoComplete="new-password" required disabled={passwordBusy} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
            <p className="student-profile__help">Use at least 12 characters, including uppercase, lowercase, a number and a symbol. Maximum 72 bytes. You will need to sign in again.</p>
            {passwordError && <p role="alert" className="student-profile__error">{passwordError}</p>}
            <button type="submit" disabled={passwordBusy}>{passwordBusy ? "Updating…" : "Update password"}</button>
          </form>}
        </section>
      </div>
    </main>
  );
}
