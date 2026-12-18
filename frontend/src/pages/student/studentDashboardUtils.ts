import type { StudentAttendanceRecord } from "../../services/studentDashboardService";

export function studentGreeting(now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now));
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

export function formatLessonTime(value: string): string {
  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return value;
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

export function summarizeAttendance(records: StudentAttendanceRecord[]) {
  const dates = new Set<string>();
  let present = 0;
  let absent = 0;

  for (const record of records) {
    if (!record.date || dates.has(record.date) ||
        (record.status !== "PRESENT" && record.status !== "ABSENT")) {
      throw new Error("Attendance records could not be read.");
    }
    dates.add(record.date);
    if (record.status === "PRESENT") present++;
    else absent++;
  }

  const total = present + absent;
  return {
    present,
    absent,
    total,
    percentage: total ? Math.round((present / total) * 100) : null,
  };
}
