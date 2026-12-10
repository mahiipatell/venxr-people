// All configuration comes from environment variables, checked once at start-up.
// A missing or invalid value stops the server with a clear message instead of
// failing later in the middle of a request.
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_SSL: z.enum(["true", "false"]).optional(),
  /** Optional: if unset, a random secret is generated once and kept in the database. */
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters").optional(),
  /** Postgres schema for the app's tables. Production uses a private schema, not "public". */
  DB_SCHEMA: z.string().regex(/^[a-z_][a-z0-9_]*$/).default("public"),
  APP_ORIGIN: z.string().default("http://localhost:5173"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM_NAME: z.string().default("Venxr People"),
  /** Brevo HTTPS email API key: use this on hosts that block SMTP ports. */
  BREVO_API_KEY: z.string().optional(),
  /** Sender address for Brevo (must be verified in Brevo). Defaults to SMTP_USER. */
  MAIL_FROM_EMAIL: z.string().email().optional(),
  SENTRY_DSN: z.string().optional(),
  SUPERADMIN_EMAIL: z.string().email().optional(),
  SUPERADMIN_NAME: z.string().default("Super Admin"),
  /** Development only: return the login code in the API response instead of emailing it. */
  DEV_SHOW_OTP: z.enum(["true", "false"]).default("false"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  console.error(`Invalid configuration:\n${lines.join("\n")}`);
  process.exit(1);
}

export const config = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
  allowedOrigins: parsed.data.APP_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean),
  databaseSsl:
    parsed.data.DATABASE_SSL !== undefined
      ? parsed.data.DATABASE_SSL === "true"
      : parsed.data.NODE_ENV === "production",
  showOtp: parsed.data.DEV_SHOW_OTP === "true" && parsed.data.NODE_ENV !== "production",
};
