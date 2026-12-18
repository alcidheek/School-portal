
import { resultRequest } from "./resultService";
import type { TeacherAcademicPeriod } from "./teacherAnnouncementService";

// The backend derives teacher identity and active period from trusted state.
export async function getTeacherTimetable(
  period: Pick<TeacherAcademicPeriod, "academic_session_id" | "term_id">,
): Promise<TimetableEntryDetails[]> {
  if (!period.academic_session_id || !period.term_id) {
    throw new Error("An active academic session and term are required.");
  }

  const response = await resultRequest<TimetableListResponse>(
    "teacher/timetable",
  );
  if (!response || !Array.isArray(response.timetable)) {
    throw new Error("The timetable response could not be read.");
  }
  if (response.timetable.some((lesson) =>
    lesson.academic_session_id !== period.academic_session_id ||
    lesson.term_id !== period.term_id
  )) {
    throw new Error("The active academic period changed. Refresh your timetable.");
  }
  return response.timetable;
}

// The backend derives student enrollment and active period from trusted state.
export async function getStudentWeeklyTimetable(): Promise<TimetableEntryDetails[]> {
  const response = await resultRequest<TimetableListResponse>(
    "student/timetable",
  );
  if (!response || !Array.isArray(response.timetable)) {
    throw new Error("The timetable response could not be read.");
  }
  return response.timetable;
}

// Reuse the same class-term configuration used by Teacher Assignments.
export type TimetableEligibility = {
  subjects: { id: string; name: string }[];
  subject_teachers: { subject_id: string; teacher: { id: string; name: string } }[];
};

export function getTimetableEligibility(classID: string, sessionID: string, termID: string) {
  const query = new URLSearchParams({ academic_session_id: sessionID, term_id: termID });
  return resultRequest<TimetableEligibility>(
    `admin/classes/${encodeURIComponent(classID)}/term-configuration?${query}`,
  );
}

// Weekdays match the Go timetable model:
// Monday = 1, Tuesday = 2, ... Friday = 5.
export type TimetableWeekday = 1 | 2 | 3 | 4 | 5;

export type LessonStatus =
  | "UPCOMING"
  | "ONGOING"
  | "COMPLETED";

// Full timetable entry returned by the backend.
export type TimetableEntry = {
  id: string;
  academic_session_id: string;
  term_id: string;
  class_id: string;
  subject_id: string;
  teacher_id: string;
  day_of_week: TimetableWeekday;
  start_time: string;
  end_time: string;
  created_at: string;
  updated_at: string;
};

// Expanded entry for timetable display.
export type TimetableEntryDetails = TimetableEntry & {
  class_name: string;
  subject_name: string;
  academic_session_name: string;
  term_name: string;
  status?: LessonStatus;
};

// Administrator timetable filters.
export type TimetableFilters = {
  academic_session_id?: string;
  term_id?: string;
  class_id?: string;
};

// Request used to create a lesson.
export type CreateTimetableLessonRequest = {
  academic_session_id: string;
  term_id: string;
  class_id: string;
  subject_id: string;
  teacher_id: string;
  day_of_week: TimetableWeekday;
  start_time: string;
  end_time: string;
};

// All fields are optional for PATCH requests.
export type UpdateTimetableLessonRequest =
  Partial<CreateTimetableLessonRequest>;

// Response returned by the timetable list endpoint.
export type TimetableListResponse = {
  timetable: TimetableEntryDetails[];
};

// Retrieve timetable entries using the selected
// academic session, term and class.
export async function getTimetable(
  filters: TimetableFilters = {}
): Promise<TimetableEntryDetails[]> {
  const query = new URLSearchParams();

  if (filters.academic_session_id) {
    query.set(
      "academic_session_id",
      filters.academic_session_id
    );
  }

  if (filters.term_id) {
    query.set("term_id", filters.term_id);
  }

  if (filters.class_id) {
    query.set("class_id", filters.class_id);
  }

  const suffix = query.toString();

  const endpoint = suffix
    ? `admin/timetable?${suffix}`
    : "admin/timetable";

  const response =
    await resultRequest<TimetableListResponse>(endpoint);

  return response.timetable ?? [];
}

// Retrieve a single timetable entry.
export async function getTimetableLesson(
  lessonID: string
): Promise<TimetableEntryDetails> {
  return resultRequest<TimetableEntryDetails>(
    `admin/timetable/${encodeURIComponent(lessonID)}`
  );
}

// Create a new timetable lesson.
export async function createTimetableLesson(
  data: CreateTimetableLessonRequest
): Promise<TimetableEntry> {
  return resultRequest<TimetableEntry>(
    "admin/timetable",
    "POST",
    data
  );
}

// Update an existing timetable lesson.
export async function updateTimetableLesson(
  lessonID: string,
  data: UpdateTimetableLessonRequest
): Promise<TimetableEntry> {
  return resultRequest<TimetableEntry>(
    `admin/timetable/${encodeURIComponent(lessonID)}`,
    "PATCH",
    data
  );
}

// Delete a timetable lesson.
export async function deleteTimetableLesson(
  lessonID: string
): Promise<void> {
  await resultRequest<void>(
    `admin/timetable/${encodeURIComponent(lessonID)}`,
    "DELETE"
  );
}
