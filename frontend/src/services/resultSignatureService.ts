import { authenticatedFetch } from "./authSession.ts";
import { readApiResponse } from "./apiResponse.ts";
import type { ClassResultReviewRole } from "./classResultReviewService.ts";

export type ResultSignatureSigner = "class-teacher" | "administrator";

const API_BASE = "http://localhost:8080/api/v1";

async function signatureDataUrl(
  path: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");

  const response = await authenticatedFetch(`${API_BASE}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    await readApiResponse(response, "Unable to load the report signature.");
    throw new Error("Unable to load the report signature.");
  }

  const blob = await response.blob();
  if (blob.type !== "image/png") {
    throw new Error("Invalid report signature image.");
  }
  signal?.throwIfAborted();

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read the report signature."));
    reader.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    reader.onload = () => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
      } else if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Invalid report signature image."));
      }
    };
    reader.readAsDataURL(blob);
  });
}

export function getClassResultSignatureDataUrl(
  role: ClassResultReviewRole,
  versionId: string,
  signer: ResultSignatureSigner,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!versionId) throw new Error("A result version is required.");
  return signatureDataUrl(
    `${role}/class-results/${encodeURIComponent(versionId)}/signatures/${signer}`,
    signal,
  );
}

export function getPublishedResultSignatureDataUrl(
  period: { academic_session_id: string; term_id: string; class_id?: string },
  signer: ResultSignatureSigner,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!period.academic_session_id || !period.term_id) {
    throw new Error("Academic session and term are required.");
  }
  const query = new URLSearchParams({
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  });
  if (period.class_id) query.set("class_id", period.class_id);
  return signatureDataUrl(
    `student/report-card/signatures/${signer}?${query}`,
    signal,
  );
}
