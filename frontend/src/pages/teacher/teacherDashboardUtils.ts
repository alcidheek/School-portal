import type { AttendanceHistoryEntry } from "../../services/attendanceService";

export function lagosToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function attendanceForDate(
  histories: AttendanceHistoryEntry[][],
  date: string,
): { present: number; absent: number; percentage: number | null } {
  let present = 0;
  let absent = 0;

  for (const history of histories) {
    for (const entry of history) {
      if (entry.date !== date) continue;
      if (!Number.isInteger(entry.present) || entry.present < 0 ||
          !Number.isInteger(entry.absent) || entry.absent < 0) {
        throw new Error("Attendance statistics could not be read.");
      }
      present += entry.present;
      absent += entry.absent;
    }
  }

  const recorded = present + absent;
  return {
    present,
    absent,
    percentage: recorded ? Math.round((present / recorded) * 100) : null,
  };
}
