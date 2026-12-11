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
  /** Public address of the app, used in invite emails. Defaults to the first APP_ORIGIN. */
  APP_URL: z.string().url().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM_NAME: z.string().default("Venxr People"),
  /** Gmail API (HTTPS, works on Render free): OAuth client + refresh token for the sending Gmail account. */
  GMAIL_CLIENT_ID: z.string().transform((v) => v.trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "")).optional(),
  GMAIL_CLIENT_SECRET: z.string().transform((v) => v.trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "")).optional(),
  // The Gmail address the codes are sent from (shown as "Venxr People <address>"). Optional:
  // without it Gmail fills in the account address itself.
  GMAIL_SENDER: z.string().transform((v) => v.trim()).optional(),
  GMAIL_REFRESH_TOKEN: z.string().transform((v) => v.trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "")).optional(),
  /** Brevo HTTPS email API key: use this on hosts that block SMTP ports. */
  BREVO_API_KEY: z.string().optional(),
  /** Sender address for Brevo (must be verified in Brevo). Defaults to SMTP_USER. */
  MAIL_FROM_EMAIL: z.string().email().optional(),
  SENTRY_DSN: z.string().optional(),
  /**
   * The first super-admin, created on every start if missing, so a fresh install always
   * has one account that can log in. HR adds everyone else from inside the app.
   */
  SUPERADMIN_EMAIL: z.string().email().default("sahil@venxr.tech"),
  SUPERADMIN_NAME: z.string().default("Sahil"),
  /**
   * Work email domains HR may add, comma-separated. "*" allows any domain.
   * Venxr uses venanalytics.io and venxr.tech; gmail.com is allowed too.
   */
  ALLOWED_EMAIL_DOMAINS: z.string().default("venanalytics.io,venxr.tech,gmail.com"),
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
  allowedDomains: parsed.data.ALLOWED_EMAIL_DOMAINS.split(",").map((s) => s.trim().toLowerCase().replace(/^@/, "")).filter(Boolean),
  showOtp: parsed.data.DEV_SHOW_OTP === "true" && parsed.data.NODE_ENV !== "production",
};
