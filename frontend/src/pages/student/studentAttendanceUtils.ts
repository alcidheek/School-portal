function attendanceDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00+01:00`);
  if (Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value) {
    return null;
  }
  return date;
}

export function formatAttendanceDate(value: string): string {
  const date = attendanceDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function attendanceWeekday(value: string): string {
  const date = attendanceDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    weekday: "long",
  }).format(date);
}

export function attendanceTermLabel(name: string, session: string): string {
  const labels: Record<string, string> = {
    FIRST_TERM: "First Term",
    SECOND_TERM: "Second Term",
    THIRD_TERM: "Third Term",
  };
  return `${labels[name] ?? name.replaceAll("_", " ")} (${session})`;
}

export function attendancePageNumbers(
  page: number,
  totalPages: number,
): (number | "ellipsis")[] {
  if (!Number.isInteger(page) || !Number.isInteger(totalPages) ||
      totalPages < 1) return [];

  const current = Math.max(1, Math.min(page, totalPages));
  const first = Math.max(1, Math.min(current - 1, totalPages - 2));
  const last = Math.min(totalPages, Math.max(current + 1, 3));
  const visible = new Set([1, totalPages]);
  for (let number = first; number <= last; number++) visible.add(number);

  const result: (number | "ellipsis")[] = [];
  let previous = 0;
  for (const number of [...visible].sort((a, b) => a - b)) {
    if (previous && number - previous === 2) result.push(previous + 1);
    else if (previous && number - previous > 2) result.push("ellipsis");
    result.push(number);
    previous = number;
  }
  return result;
}
