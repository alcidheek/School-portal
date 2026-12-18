import { useEffect, useRef, useState } from "react";
import { PenLine, Trash2, Upload } from "lucide-react";
import {
  deleteMedia,
  getMediaObjectUrl,
  uploadMedia,
  validateSignature,
} from "../../services/mediaService";

export default function AdminSignatureSettings() {
  const input = useRef<HTMLInputElement>(null);
  const currentUrl = useRef<string | null>(null);
  const mounted = useRef(false);
  const submitting = useRef(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function replacePreview(url: string | null) {
    if (!mounted.current) {
      if (url) URL.revokeObjectURL(url);
      return;
    }
    const previous = currentUrl.current;
    currentUrl.current = url;
    setSignature(url);
    if (previous && previous !== url) URL.revokeObjectURL(previous);
  }

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();

    async function load() {
      try {
        const url = await getMediaObjectUrl("signature", controller.signal);
        if (controller.signal.aborted) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        replacePreview(url);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Unable to load signature.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => {
      mounted.current = false;
      controller.abort();
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
      currentUrl.current = null;
    };
  }, []);

  async function upload(file: File) {
    if (submitting.current || loading) return;
    const validation = validateSignature(file);
    setError(validation ?? "");
    setSuccess("");
    if (validation) return;

    submitting.current = true;
    setBusy(true);
    setConfirmRemove(false);
    try {
      await uploadMedia("signature", file);
      try {
        replacePreview(await getMediaObjectUrl("signature"));
        if (mounted.current) setSuccess("Signature updated.");
      } catch {
        if (mounted.current) setError("Signature saved, but the preview could not be refreshed.");
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Signature upload failed.");
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function remove() {
    if (submitting.current || loading) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await deleteMedia("signature");
      replacePreview(null);
      if (mounted.current) {
        setConfirmRemove(false);
        setSuccess("Signature removed.");
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Signature removal failed.");
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <section className="security-card" aria-labelledby="admin-signature-title">
      <h2 id="admin-signature-title"><PenLine size={20} /> Signature</h2>
      <p>Your handwritten signature for approving result reports.</p>
      {loading ? <p role="status">Loading signature…</p> : signature ? (
        <img src={signature} alt="Your registered handwritten signature"
          style={{ display: "block", maxWidth: "100%", maxHeight: 120, background: "#fff" }} />
      ) : <p>No signature uploaded.</p>}

      <input ref={input} type="file" accept=".png,image/png" hidden
        aria-label="Choose signature image" disabled={loading || busy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }} />
      <button type="button" disabled={loading || busy} onClick={() => input.current?.click()}>
        <Upload size={16} /> {busy ? "Saving…" : signature ? "Update Signature" : "Upload Signature"}
      </button>
      {signature && (
        <button type="button" disabled={loading || busy} onClick={() => setConfirmRemove(true)}>
          <Trash2 size={16} /> Remove
        </button>
      )}
      {confirmRemove && (
        <div>
          <p>Remove your current profile signature?</p>
          <button type="button" disabled={busy} onClick={() => void remove()}>Confirm removal</button>
          <button type="button" disabled={busy} onClick={() => setConfirmRemove(false)}>Cancel</button>
        </div>
      )}
      <p>PNG only · Maximum 2 MB. A transparent background is recommended. Uploading a signature does not approve a result.</p>
      {success && <p className="security-success" role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
