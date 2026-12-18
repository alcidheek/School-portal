import { useRef, useState } from "react";
import { PenLine, Trash2, Upload } from "lucide-react";
import {
  deleteMedia,
  uploadMedia,
  validateSignature,
} from "../../services/mediaService.ts";

type Props = {
  signatureSrc: string | null;
  disabled?: boolean;
  onChanged: () => Promise<void>;
};

export default function TeacherSignaturePanel({
  signatureSrc,
  disabled = false,
  onChanged,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function upload(file: File) {
    if (submitting.current || disabled) return;
    setError("");
    setSuccess("");
    const validation = validateSignature(file);
    if (validation) {
      setError(validation);
      return;
    }

    submitting.current = true;
    setBusy(true);
    setConfirmRemove(false);
    try {
      await uploadMedia("signature", file);
      setSuccess("Profile signature updated.");
      try {
        await onChanged();
      } catch {
        setError("Signature saved, but the preview could not be refreshed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signature upload failed.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (submitting.current || disabled) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await deleteMedia("signature");
      setSuccess("Profile signature removed.");
      setConfirmRemove(false);
      try {
        await onChanged();
      } catch {
        setError("Signature removed, but the preview could not be refreshed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signature removal failed.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="teacher-profile-panel" aria-labelledby="teacher-signature-title">
      <div className="teacher-profile-panel-heading">
        <div>
          <h2 id="teacher-signature-title"><PenLine size={21} /> Signature</h2>
          <p>Your handwritten signature for signing result reports.</p>
        </div>
      </div>

      <div className="teacher-profile-signature-preview">
        {signatureSrc
          ? <img src={signatureSrc} alt="Your registered handwritten signature" />
          : <p>No signature preview available.</p>}
      </div>

      <input
        ref={input}
        type="file"
        accept=".png,image/png"
        hidden
        aria-label="Choose signature image"
        disabled={disabled || busy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }}
      />

      <div className="teacher-profile-actions">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={16} />
          {busy ? "Saving…" : signatureSrc ? "Update Signature" : "Upload Signature"}
        </button>
        {signatureSrc && (
          <button
            type="button"
            className="danger"
            disabled={disabled || busy}
            onClick={() => setConfirmRemove(true)}
          >
            <Trash2 size={16} /> Remove
          </button>
        )}
      </div>

      {confirmRemove && (
        <div>
          <p>Remove your current profile signature?</p>
          <div className="teacher-profile-actions">
            <button type="button" disabled={busy} onClick={() => void remove()}>
              Confirm removal
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <p className="teacher-profile-help">
        PNG only · Maximum 2 MB. A transparent background is recommended.
        Uploading a signature does not sign any result.
      </p>
      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
