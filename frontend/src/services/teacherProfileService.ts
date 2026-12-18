import { authenticatedFetch } from "./authSession.ts";
import { readApiResponse } from "./apiResponse.ts";

export {
  changePassword as changeTeacherPassword,
  strongPasswordError,
} from "./accountSecurityService.ts";

export type TeacherProfile = {
  user_id: string;
  full_name: string;
  email: string;
  phone: string;
  role: "TEACHER";
  employee_number: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type TeacherProfileUpdate = {
  full_name?: string;
  phone?: string;
};

const API_BASE = "http://localhost:8080/api/v1";

async function profileRequest<T>(
  path: string,
  data?: TeacherProfileUpdate,
): Promise<T> {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Please sign in again.");

  const response = await authenticatedFetch(`${API_BASE}${path}`, {
    method: data ? "PATCH" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });

  if (response.ok && response.status === 204) return undefined as T;
  return readApiResponse<T>(response, "Unable to update your profile.");
}

export async function getTeacherProfile(): Promise<TeacherProfile> {
  const profile = await profileRequest<TeacherProfile>("/me");
  if (profile.role !== "TEACHER") {
    throw new Error("Teacher access is required.");
  }
  return profile;
}

export function updateTeacherProfile(
  data: TeacherProfileUpdate,
): Promise<void> {
  return profileRequest<void>("/teacher/profile", data);
}
