import type {
  ClassResultReviewData,
  ResultVersionData,
  SchoolBranding,
} from "../components/results/ReportCardPdf.tsx";
import { getMediaObjectUrl } from "./mediaService.ts";
import { resultRequest } from "./resultService.ts";

export type ClassResultPeriod = {
  class_id: string;
  academic_session_id: string;
  term_id: string;
};

export type ClassResultReviewRole = "teacher" | "admin";

export type ClassResultRemarkInput = {
  student_id: string;
  remark: string;
};

export type ClassSubjectSubmissionProgress = {
  subject_id: string;
  subject_name: string;
  status: "missing" | "draft" | "submitted" | "rejected" | "approved";
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
};

export type ClassSubmissionProgress = {
  batches: ClassSubjectSubmissionProgress[];
  publication?: {
    published_by: string;
    published_at: string;
  } | null;
};

function periodQuery(period: ClassResultPeriod): string {
  if (!period.class_id || !period.academic_session_id || !period.term_id) {
    throw new Error("Class, academic session, and term are required.");
  }

  return new URLSearchParams({
    class_id: period.class_id,
    academic_session_id: period.academic_session_id,
    term_id: period.term_id,
  }).toString();
}

export function getLatestClassResultReview(
  role: ClassResultReviewRole,
  period: ClassResultPeriod,
): Promise<ClassResultReviewData> {
  return resultRequest<ClassResultReviewData>(
    `${role}/class-results/latest?${periodQuery(period)}`,
  );
}

export function getClassSubmissionProgress(
  period: ClassResultPeriod,
  role: ClassResultReviewRole = "teacher",
): Promise<ClassSubmissionProgress> {
  return resultRequest<ClassSubmissionProgress>(
    `${role === "admin" ? "admin/result-batches" : "teacher/class-results/progress"}?${periodQuery(period)}`,
  );
}

export function compileClassResult(
  period: ClassResultPeriod,
): Promise<ResultVersionData> {
  return resultRequest<ResultVersionData>(
    "teacher/class-results/compile",
    "POST",
    {
      class_id: period.class_id,
      academic_session_id: period.academic_session_id,
      term_id: period.term_id,
    },
  );
}

export function getClassResultReview(
  role: ClassResultReviewRole,
  versionId: string,
): Promise<ClassResultReviewData> {
  if (!versionId) throw new Error("A class-result version is required.");

  return resultRequest<ClassResultReviewData>(
    `${role}/class-results/${encodeURIComponent(versionId)}`,
  );
}

export function getSchoolBranding(): Promise<SchoolBranding> {
  return resultRequest<SchoolBranding>("school-profile");
}

export function getSchoolLogoObjectUrl(signal?: AbortSignal): Promise<string | null> {
  return getMediaObjectUrl("school-logo", signal);
}

export function saveClassResultRemarks(
  role: ClassResultReviewRole,
  versionId: string,
  remarks: ClassResultRemarkInput[],
): Promise<void> {
  if (!versionId) throw new Error("A class-result version is required.");
  if (remarks.length === 0) throw new Error("At least one student remark is required.");

  return resultRequest<void>(`${role}/class-results/remarks`, "POST", {
    version_id: versionId,
    remarks,
  });
}

export function signClassResult(versionId: string): Promise<ResultVersionData> {
  if (!versionId) throw new Error("A class-result version is required.");

  return resultRequest<ResultVersionData>("teacher/class-results/sign", "POST", {
    version_id: versionId,
  });
}

export function approveClassResult(versionId: string): Promise<ResultVersionData> {
  if (!versionId) throw new Error("A class-result version is required.");

  return resultRequest<ResultVersionData>("admin/class-results/approve", "POST", {
    version_id: versionId,
  });
}

export function returnClassResult(
  versionId: string,
  reason: string,
  subjectIds: string[],
): Promise<ResultVersionData> {
  if (!versionId) throw new Error("A class-result version is required.");
  if (!reason.trim()) throw new Error("A return reason is required.");
  if (subjectIds.length === 0 || subjectIds.some((id) => !id.trim())) {
    throw new Error("Select at least one subject for correction.");
  }
  if (new Set(subjectIds).size !== subjectIds.length) {
    throw new Error("Duplicate subject selections are not allowed.");
  }

  return resultRequest<ResultVersionData>("admin/class-results/return", "POST", {
    version_id: versionId,
    reason: reason.trim(),
    subject_ids: subjectIds,
  });
}
