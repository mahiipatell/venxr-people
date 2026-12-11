// Request schemas shared by the app (form checks) and the API (the real check).
import { z } from "zod";
import { DAY_KINDS, EMPLOYMENT_TYPES, GENDERS, ROLES } from "./constants";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use the time format HH:mm");
const email = z.string().trim().toLowerCase().email("Enter a valid email");
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number");

export const otpRequestSchema = z.object({ email });
export const otpVerifySchema = z.object({ email, code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });
export const refreshSchema = z.object({ refreshToken: z.string().min(20) });

export const checkInSchema = z.object({
  mode: z.enum(["office", "wfh", "on_duty"]),
  locationId: z.string().uuid().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000),
});
export const checkOutSchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  accuracy: z.number().min(0).max(100_000).optional(),
});

export const correctionSchema = z.object({
  outTime: time,
  reason: z.string().trim().min(3, "Add a short reason").max(500),
});

export const leaveCreateSchema = z
  .object({
    leaveTypeId: z.string().uuid(),
    startDate: isoDate,
    endDate: isoDate,
    half: z.enum(["none", "first", "second"]).default("none"),
    reason: z.string().trim().min(3, "Add a short reason").max(500),
    /** Managers only: who approves for their team while they're away. */
    cover: z.enum(["manager", "hr"]).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, { message: "End date can't be before the start date", path: ["endDate"] })
  .refine((v) => v.half === "none" || v.startDate === v.endDate, {
    message: "A half day must be a single date",
    path: ["half"],
  });

export const leaveQuoteSchema = z.object({
  leaveTypeId: z.string().uuid(),
  startDate: isoDate,
  endDate: isoDate,
  half: z.enum(["none", "first", "second"]).default("none"),
});

export const dayRequestSchema = z.object({
  kind: z.enum(DAY_KINDS),
  dates: z.array(isoDate).min(1).max(20),
  reason: z.string().trim().max(500).default(""),
});

export const decideSchema = z.object({
  comment: z.string().trim().max(500).default(""),
});
export const rejectSchema = z.object({
  comment: z.string().trim().min(3, "Add a comment so they know why").max(500),
});

export const onboardingSchema = z.object({
  phone: phone.optional(),
  personalEmail: email.optional().or(z.literal("")),
  gender: z.enum(GENDERS).optional(),
  emergencyName: z.string().trim().min(2).max(100).optional(),
  emergencyRelation: z.string().trim().min(2).max(50).optional(),
  emergencyPhone: phone.optional(),
  complete: z.boolean().optional(),
});

export const employeeCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email,
  designation: z.string().trim().min(2).max(100),
  department: z.string().trim().min(2).max(100),
  managerEmail: email.optional().or(z.literal("")),
  joiningDate: isoDate,
  employmentType: z.enum(EMPLOYMENT_TYPES).default("full_time"),
  role: z.enum(ROLES).default("employee"),
  probationEndDate: isoDate.optional().or(z.literal("")),
  gender: z.enum(GENDERS).optional().or(z.literal("")),
  isFinance: z.boolean().default(false),
  /** Marks them as a manager now, so they get Approvals and Team before anyone reports to them. */
  isManager: z.boolean().default(false),
  /** Optional: HR's own employee ID. Left empty, the app gives the next VNX-0000 number. */
  employeeCode: z
    .string()
    .trim()
    .max(20, "Use 20 characters or fewer")
    .regex(/^[A-Za-z0-9][A-Za-z0-9\-_/]*$/, "Use letters, numbers and - _ / only")
    .optional()
    .or(z.literal("")),
  /** Optional opening balance from HR's sheet ("leave balance today"). */
  leaveBalanceToday: z.number().min(0).max(100).refine((n) => Number.isInteger(n * 2), "Use whole or half days").optional(),
});
export const employeeUpdateSchema = employeeCreateSchema.partial().extend({
  isFinance: z.boolean().optional(),
  isManager: z.boolean().optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(["active", "offboarded"]).optional(),
});

export const balanceAdjustSchema = z.object({
  delta: z.number().min(-60).max(60).refine((n) => n !== 0 && Number.isInteger(n * 2), "Use whole or half days"),
  reason: z.string().trim().min(3).max(300),
});

export const LEAVE_FREQUENCIES = ["monthly", "quarterly", "half_yearly", "yearly"] as const;
export const LEAVE_FREQUENCY_LABELS: Record<(typeof LEAVE_FREQUENCIES)[number], string> = {
  monthly: "Every month",
  quarterly: "Every quarter (3 months)",
  half_yearly: "Every half-year (6 months)",
  yearly: "Every year",
};

/** A new leave type from HR's configurator. */
export const leaveTypeCreateSchema = z.object({
  name: z.string().trim().min(2, "Add a name").max(40),
  /** Days per period. Leave out to use the shared yearly balance. */
  quotaDays: z.number().min(0.5).max(365).refine((n) => Number.isInteger(n * 2), "Use whole or half days").nullable().default(null),
  frequency: z.enum(LEAVE_FREQUENCIES).nullable().default(null),
  employmentTypes: z.array(z.enum(["full_time", "part_time", "intern", "contract"])).min(1, "Pick at least one employment type"),
  genders: z.array(z.enum(["female", "male", "non_binary"])).nullable().default(null),
  afterProbation: z.boolean().default(false),
  noticeDays: z.number().int().min(0).max(120).default(0),
  maxDays: z.number().int().min(1).max(365).nullable().default(null),
  halfDayAllowed: z.boolean().default(false),
  documentAfterDays: z.number().int().min(1).max(60).nullable().default(null),
}).refine((v) => (v.quotaDays === null) === (v.frequency === null), { message: "Give both the number of days and how often", path: ["frequency"] });

export const leaveTypeUpdateSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  quotaDays: z.number().min(0.5).max(365).refine((n) => Number.isInteger(n * 2), "Use whole or half days").nullable().optional(),
  frequency: z.enum(LEAVE_FREQUENCIES).nullable().optional(),
  employmentTypes: z.array(z.enum(["full_time", "part_time", "intern", "contract"])).min(1).optional(),
  genders: z.array(z.enum(["female", "male", "non_binary"])).nullable().optional(),
  afterProbation: z.boolean().optional(),
  noticeDays: z.number().int().min(0).max(120).optional(),
  maxDays: z.number().int().min(1).max(365).nullable().optional(),
  halfDayAllowed: z.boolean().optional(),
  documentAfterDays: z.number().int().min(1).max(60).nullable().optional(),
  backdateDays: z.number().int().min(0).max(30).optional(),
  active: z.boolean().optional(),
});

export const leaveSettingsSchema = z.object({
  monthlyCredit: z.number().min(0).max(5).optional(),
  probationCredit: z.number().min(0).max(5).optional(),
  carryOverMax: z.number().min(0).max(60).optional(),
});

export const locationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.enum(["office", "client"]),
  address: z.string().trim().max(300).default(""),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  radiusM: z.number().int().min(30).max(2000).default(100),
  /** Optional boundary: 4 corner points [lat, lng]. When set, it replaces the circle. */
  corners: z.array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])).length(4, "Set all 4 corners").nullable().optional(),
  active: z.boolean().default(true),
});

export const correctionDecisionSchema = z.object({
  approve: z.boolean(),
  outTime: time.optional(),
  comment: z.string().trim().max(500).default(""),
});

export const offboardStartSchema = z.object({ lastWorkingDay: isoDate });
export const clearanceSchema = z.object({ kind: z.enum(["hr", "manager", "finance"]) });

/** HR policy upload (M6). The PDF travels as a file; these are the form fields beside it. */
export const policyUploadSchema = z.object({
  title: z.string().trim().min(2, "Add a title").max(120),
  category: z.string().trim().min(2, "Add a category").max(60),
  effectiveFrom: isoDate,
  body: z.string().trim().max(50_000).default(""),
  note: z.string().trim().max(300).default(""),
});

/** Badges (M4). */
export const BADGE_ICONS = ["star", "trophy", "rocket", "bulb", "heart", "target", "users", "medal", "sparkle"] as const;
export const badgeSchema = z.object({
  name: z.string().trim().min(2, "Add a name").max(40),
  icon: z.enum(BADGE_ICONS).default("star"),
  description: z.string().trim().max(200).default(""),
});
export const badgeUpdateSchema = badgeSchema.partial().extend({ active: z.boolean().optional() });
export const badgeAwardSchema = z.object({
  badgeId: z.string().uuid(),
  userId: z.string().uuid(),
  citation: z.string().trim().min(5, "Say in a line what they did").max(300),
});

/** Expense claims (M5). Amounts travel in rupees (2 decimals) and are stored in paise. */
export const EXPENSE_CATEGORIES = ["Travel", "Local conveyance", "Client meeting", "Food", "Office supplies", "Software", "Other"] as const;
export const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.coerce.number().positive("Enter the amount").max(1_000_000, "That's over Rs 10 lakh. Talk to Finance.")
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use up to 2 decimals"),
  spentOn: isoDate,
  description: z.string().trim().min(3, "Say what it was for").max(500),
});
export const expensePaySchema = z.object({ reference: z.string().trim().max(100).default("") });

export const roleUpdateSchema = z.object({ role: z.enum(ROLES) });

export type CheckInInput = z.infer<typeof checkInSchema>;
export type LeaveCreateInput = z.infer<typeof leaveCreateSchema>;
export type DayRequestInput = z.infer<typeof dayRequestSchema>;
export type EmployeeCreateInput = z.infer<typeof employeeCreateSchema>;
