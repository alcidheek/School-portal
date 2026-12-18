import { authenticatedFetch } from "./authSession";
import { readApiResponse } from "./apiResponse";
import type { StudentAnnouncement } from "./studentDashboardService";

export type AnnouncementStatus = "all" | "unread" | "read";

export type DeliveredStudentAnnouncement = StudentAnnouncement & {
  notification_id: string;
};

export type StudentAnnouncementCounts = {
  all: number;
  unread: number;
  read: number;
};

export type StudentAnnouncementPage = {
  announcements: DeliveredStudentAnnouncement[];
  counts: StudentAnnouncementCounts;
  total: number;
  page: number;
  page_size: number;
};

export const STUDENT_ANNOUNCEMENT_COUNT_CHANGED =
  "student-announcement-count-changed";

async function announcementRequest<T>(
  path: string,
  method: "GET" | "PATCH",
  signal?: AbortSignal,
): Promise<T> {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");

  const response = await authenticatedFetch(
    `http://localhost:8080/api/v1/${path}`,
    {
      method,
      headers: { Authorization: `Bearer ${token}` },
      signal,
    },
  );
  if (response.ok && response.status === 204) return undefined as T;
  return readApiResponse<T>(response, "Unable to load announcements.");
}

export async function getStudentAnnouncementPage(
  status: AnnouncementStatus = "all",
  search = "",
  page = 1,
  signal?: AbortSignal,
): Promise<StudentAnnouncementPage> {
  const query = new URLSearchParams({
    status,
    search: search.trim(),
    page: String(page),
    page_size: "5",
  });
  const result = await announcementRequest<StudentAnnouncementPage>(
    `student/announcements?${query}`, "GET", signal,
  );

  if (!result || !Array.isArray(result.announcements) ||
      !result.counts ||
      ![result.total, result.counts.all, result.counts.unread,
        result.counts.read].every((value) =>
          Number.isSafeInteger(value) && value >= 0
        ) ||
      result.page !== page || result.page_size !== 5 ||
      result.counts.all !== result.counts.unread + result.counts.read ||
      result.announcements.some((item) =>
        !item.id || !item.notification_id ||
        typeof item.title !== "string" ||
        typeof item.message !== "string" ||
        !Number.isFinite(Date.parse(item.published_at))
      )) {
    throw new Error("The announcement response could not be read.");
  }
  return result;
}

export async function markStudentAnnouncementRead(notificationID: string) {
  if (!notificationID) throw new Error("The announcement notification is missing.");
  await announcementRequest<void>(
    `student/notifications/${encodeURIComponent(notificationID)}/read`,
    "PATCH",
  );
}

export function publishStudentAnnouncementCount(unreadCount: number) {
  window.dispatchEvent(new CustomEvent(STUDENT_ANNOUNCEMENT_COUNT_CHANGED, {
    detail: { unreadCount },
  }));
}
