export const ROLES = ["superadmin", "hr", "employee"] as const;
export type Role = (typeof ROLES)[number];

export const GENDERS = ["female", "male", "non_binary"] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABELS: Record<Gender, string> = {
  female: "Female",
  male: "Male",
  non_binary: "Non-binary",
};

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "intern", "contract"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  intern: "Intern",
  contract: "Contract",
};

/** Single-day requests: regular WFH, women's health WFH, On duty. */
export const DAY_KINDS = ["wfh", "wh_wfh", "on_duty", "wed_swap"] as const;
export type DayKind = (typeof DAY_KINDS)[number];

export const REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const ATTENDANCE_MODES = ["office", "client", "wfh", "on_duty"] as const;
export type AttendanceMode = (typeof ATTENDANCE_MODES)[number];

export const SESSION_STATUSES = ["open", "closed", "incomplete", "corrected"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** Monthly limits confirmed by HR. */
export const WFH_PER_MONTH = 2;
export const WH_WFH_PER_MONTH = 2;

/** A session still open this long after check-in becomes "Incomplete". */
export const MISSED_CHECKOUT_HOURS = 16;
/** Missed check-outs must be reported within this many days. */
export const CORRECTION_WINDOW_DAYS = 3;
