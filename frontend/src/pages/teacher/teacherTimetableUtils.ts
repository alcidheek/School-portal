import type {
  TimetableEntryDetails,
  TimetableWeekday,
} from "../../services/timetableService";

export const SCHOOL_DAYS = [
  { id: 1, name: "Monday", short: "Mon" },
  { id: 2, name: "Tuesday", short: "Tue" },
  { id: 3, name: "Wednesday", short: "Wed" },
  { id: 4, name: "Thursday", short: "Thu" },
  { id: 5, name: "Friday", short: "Fri" },
] as const;

export function timeSeconds(value: string): number {
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(value)) {
    throw new Error("A scheduled lesson has an invalid time.");
  }
  const [hours, minutes, seconds = 0] = value.split(":").map(Number);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new Error("A scheduled lesson has an invalid time.");
  }
  return hours * 3600 + minutes * 60 + seconds;
}

export function timeLabel(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}${
    remainder ? `:${String(remainder).padStart(2, "0")}` : ""
  }`;
}

export function orderedLessons(lessons: TimetableEntryDetails[]) {
  return [...lessons].sort((a, b) =>
    a.day_of_week - b.day_of_week ||
    timeSeconds(a.start_time) - timeSeconds(b.start_time) ||
    timeSeconds(a.end_time) - timeSeconds(b.end_time) ||
    a.id.localeCompare(b.id),
  );
}

export function timetableSlots(lessons: TimetableEntryDetails[]) {
  const boundaries = new Set<number>();
  for (const lesson of lessons) {
    const start = timeSeconds(lesson.start_time);
    const end = timeSeconds(lesson.end_time);
    if (end <= start) {
      throw new Error("A scheduled lesson must end after it starts.");
    }
    boundaries.add(start);
    boundaries.add(end);
  }
  const times = [...boundaries].sort((a, b) => a - b);
  return times.slice(0, -1).map((start, index) => ({
    start,
    end: times[index + 1],
  }));
}

export function conflictingLessonIds(lessons: TimetableEntryDetails[]) {
  const conflicts = new Set<string>();
  const ordered = orderedLessons(lessons);
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length; j++) {
      const a = ordered[i];
      const b = ordered[j];
      if (a.day_of_week !== b.day_of_week) break;
      if (timeSeconds(b.start_time) >= timeSeconds(a.end_time)) break;
      conflicts.add(a.id);
      conflicts.add(b.id);
    }
  }
  return conflicts;
}

export function subjectColor(subjectId: string) {
  let hash = 0;
  for (const character of subjectId) {
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  }
  return ["blue", "green", "purple", "gold"][hash % 4];
}

export function teachingLoad(lessons: TimetableEntryDetails[]) {
  const groups = new Map<string, {
    subjectId: string;
    subjectName: string;
    classId: string;
    className: string;
    count: number;
  }>();
  for (const lesson of lessons) {
    const key = JSON.stringify([lesson.subject_id, lesson.class_id]);
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
    } else {
      groups.set(key, {
        subjectId: lesson.subject_id,
        subjectName: lesson.subject_name,
        classId: lesson.class_id,
        className: lesson.class_name,
        count: 1,
      });
    }
  }
  return [...groups.values()].sort((a, b) =>
    a.subjectName.localeCompare(b.subjectName) ||
    a.className.localeCompare(b.className) ||
    a.subjectId.localeCompare(b.subjectId) ||
    a.classId.localeCompare(b.classId),
  );
}

export function lagosToday(now = new Date()) {
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    weekday: "long",
  }).format(now);
  const day = SCHOOL_DAYS.find((item) => item.name === weekday);
  return {
    weekday: day?.id as TimetableWeekday | undefined,
    label: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      weekday: "long",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(now),
  };
}
