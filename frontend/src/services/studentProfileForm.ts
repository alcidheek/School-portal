import type {
  GuardianRelationship,
  StudentGender,
} from "./adminService";

export const STUDENT_GENDERS = [
  { value: "MALE", label: "Male" },
  { value: "FEMALE", label: "Female" },
  { value: "OTHER", label: "Other" },
] as const;

export const GUARDIAN_RELATIONSHIPS = [
  { value: "FATHER", label: "Father" },
  { value: "MOTHER", label: "Mother" },
  { value: "GUARDIAN", label: "Guardian" },
  { value: "OTHER", label: "Other" },
] as const;

export type StudentProfileFormValues = {
  date_of_birth: string;
  gender: StudentGender | "";
  home_address: string;
  guardian_relationship: GuardianRelationship | "";
  guardian_email: string;
};

export function studentToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function normalizeStudentProfileForm(
  input: Partial<Record<keyof StudentProfileFormValues, string | null>>,
  required: boolean,
): StudentProfileFormValues {
  const birthDate = (input.date_of_birth ?? "").trim();
  const gender = (input.gender ?? "").trim().toUpperCase();
  const address = (input.home_address ?? "").trim();
  const relationship = (input.guardian_relationship ?? "").trim().toUpperCase();
  const email = (input.guardian_email ?? "").trim().toLowerCase();

  if (required && (!birthDate || !gender || !address || !relationship)) {
    throw new Error(
      "Date of birth, gender, home address and guardian relationship are required.",
    );
  }
  if (birthDate) {
    const date = new Date(`${birthDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) ||
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== birthDate ||
        birthDate > studentToday()) {
      throw new Error("Enter a valid date of birth that is not in the future.");
    }
  }
  if (gender && !STUDENT_GENDERS.some((item) => item.value === gender)) {
    throw new Error("Select a valid gender.");
  }
  if (relationship &&
      !GUARDIAN_RELATIONSHIPS.some((item) => item.value === relationship)) {
    throw new Error("Select a valid guardian relationship.");
  }
  if (Array.from(address).length > 2000 || address.includes("\0")) {
    throw new Error("Enter a home address of at most 2000 characters.");
  }
  if (email && (email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email))) {
    throw new Error("Enter a valid guardian email address or leave it empty.");
  }

  return {
    date_of_birth: birthDate,
    gender: gender as StudentGender | "",
    home_address: address,
    guardian_relationship: relationship as GuardianRelationship | "",
    guardian_email: email,
  };
}
