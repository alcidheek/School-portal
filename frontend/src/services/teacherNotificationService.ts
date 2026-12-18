import { resultRequest } from "./resultService";

export type TeacherNotificationType =
  | "ANNOUNCEMENT"
  | "LESSON_REMINDER";

export type TeacherNotification = {
  id: string;
  type: TeacherNotificationType;
  title: string;
  message: string;
  created_at: string;
  read_at?: string | null;
  announcement_id?: string;
  timetable_entry_id?: string;
  lesson_date?: string;
};

type NotificationListResponse = {
  notifications: TeacherNotification[];
};

type UnreadCountResponse = {
  unread_count: number;
};

type MarkAllReadResponse = {
  updated_count: number;
};

export async function listTeacherNotifications(limit = 100) {
  const response = await resultRequest<NotificationListResponse>(
    `teacher/notifications?limit=${limit}`,
  );
  return response.notifications;
}

export async function getTeacherUnreadCount() {
  const response = await resultRequest<UnreadCountResponse>(
    "teacher/notifications/unread-count",
  );
  return response.unread_count;
}

export async function markTeacherNotificationRead(id: string) {
  await resultRequest<void>(
    `teacher/notifications/${encodeURIComponent(id)}/read`,
    "PATCH",
  );
}

export async function markAllTeacherNotificationsRead() {
  return resultRequest<MarkAllReadResponse>(
    "teacher/notifications/read-all",
    "PATCH",
  );
}
