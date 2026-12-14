import { isDemo } from "../db/pool";
// Sends login codes. Picked by configuration, first match wins:
//  - Gmail API over HTTPS (GMAIL_CLIENT_ID + GMAIL_CLIENT_SECRET + GMAIL_REFRESH_TOKEN): sends as a
//    real Gmail message, signed by Google, so Microsoft 365 inboxes accept it without any DNS change.
//    Works on Render's free tier (no SMTP ports needed).
//  - Brevo's HTTPS email API (BREVO_API_KEY): needs the sender's domain authenticated in Brevo.
//  - Gmail SMTP with an app password (SMTP_USER + SMTP_PASS): works on paid hosting.
// With neither (local development, tests), the code is printed to the log.
// Whatever happens here, HR can still show a person a login code in the app.
import nodemailer from "nodemailer";
import { config } from "../config";

const SEND_TIMEOUT_MS = 10_000;

const smtp =
  config.SMTP_USER && config.SMTP_PASS
    ? nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
        // Fail fast instead of leaving the login screen spinning.
        connectionTimeout: SEND_TIMEOUT_MS,
        greetingTimeout: SEND_TIMEOUT_MS,
        socketTimeout: SEND_TIMEOUT_MS,
      })
    : null;

const gmailApi = Boolean(config.GMAIL_CLIENT_ID && config.GMAIL_CLIENT_SECRET && config.GMAIL_REFRESH_TOKEN);
export const mailerMode = gmailApi ? "gmail-api" : config.BREVO_API_KEY ? "brevo" : smtp ? "smtp" : "log";

// Gmail API: swap the long-lived refresh token for a 1-hour access token, cached.
let gmailToken: { value: string; until: number } | null = null;
async function gmailAccessToken(): Promise<string> {
  if (gmailToken && gmailToken.until > Date.now() + 60_000) return gmailToken.value;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.GMAIL_CLIENT_ID!,
      client_secret: config.GMAIL_CLIENT_SECRET!,
      refresh_token: config.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gmail token ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  gmailToken = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
  return gmailToken.value;
}

/** Startup check: says which Gmail setting is wrong without printing any of them. */
export async function checkGmail(): Promise<void> {
  if (!gmailApi) return;
  const id = config.GMAIL_CLIENT_ID!, secret = config.GMAIL_CLIENT_SECRET!, token = config.GMAIL_REFRESH_TOKEN!;
  const shape = [
    id.endsWith(".apps.googleusercontent.com") ? null : "GMAIL_CLIENT_ID should end with .apps.googleusercontent.com",
    secret.startsWith("GOCSPX-") ? null : "GMAIL_CLIENT_SECRET should start with GOCSPX-",
    token.startsWith("1//") ? null : "GMAIL_REFRESH_TOKEN should start with 1//",
  ].filter(Boolean);
  for (const s of shape) console.error(`Gmail setup: ${s}`);
  try {
    await gmailAccessToken();
    console.log("Gmail setup: OK, Google accepted the settings");
  } catch (err) {
    console.error(`Gmail setup: Google refused the settings: ${(err as Error).message.replace(/\s+/g, " ")}`);
  }
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const mimeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);

/** A plain RFC 5322 message with text and HTML parts. Exported for tests. */
export function buildMime(from: string | null, to: string, toName: string, subject: string, text: string, html: string): string {
  const boundary = `vp_${Math.random().toString(36).slice(2)}`;
  const nameSafe = (n: string) => mimeWord(n.replace(/["\\\r\n]/g, ""));
  return [
    ...(from ? [`From: "${nameSafe(config.MAIL_FROM_NAME)}" <${from}>`] : []),
    `To: "${nameSafe(toName)}" <${to}>`,
    `Subject: ${mimeWord(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(text).toString("base64"),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(html).toString("base64"),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

async function sendWithGmail(to: string, name: string, subject: string, text: string, html: string) {
  const token = await gmailAccessToken();
  // The gmail.send permission can't look up the account's own address, so it comes from
  // GMAIL_SENDER. Without it the From line is left out and Gmail fills in the account address.
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: b64url(buildMime(config.GMAIL_SENDER || null, to, name, subject, text, html)) }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (res.status === 401) gmailToken = null;
  if (!res.ok) throw new Error(`Gmail send ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function send(to: string, name: string, subject: string, text: string, html: string): Promise<void> {
  // The public demo never emails anyone (its people are fictional).
  if (isDemo()) return;
  if (mailerMode === "gmail-api") {
    await sendWithGmail(to, name, subject, text, html);
    return;
  }
  if (mailerMode === "brevo") {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": config.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: config.MAIL_FROM_NAME, email: config.MAIL_FROM_EMAIL ?? config.SMTP_USER },
        to: [{ email: to, name }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  if (mailerMode === "smtp") {
    await smtp!.sendMail({ from: `"${config.MAIL_FROM_NAME}" <${config.SMTP_USER}>`, to, subject, text, html });
    return;
  }
  if (!config.isTest) console.log(`[dev] Email to ${to}: ${subject}`);
}

/** The app's address for links in emails: APP_URL, or the first APP_ORIGIN. */
export const appUrl = () => config.APP_URL ?? config.allowedOrigins[0] ?? "";

/** HR added someone (or pressed Resend invite): how to install and log in. */
export async function sendInvite(to: string, name: string, kind: "invite" | "reminder" = "invite"): Promise<void> {
  const firstName = name.split(" ")[0];
  const link = appUrl();
  const subject = kind === "invite" ? "You're invited to Venxr People" : "Finish setting up Venxr People";
  const lead =
    kind === "invite"
      ? "HR has added you to Venxr People, the app for attendance, leave and WFH."
      : "Your Venxr People profile isn't finished yet. It takes about 2 minutes.";
  const text =
    `Hi ${firstName},\n\n${lead}\n\nOpen ${link} on your phone, enter ${to}, and type the 6-digit code we email you.\n\n` +
    `This mailbox isn't monitored. For help, contact HR.`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#1A1A1A;max-width:420px">` +
    `<p>Hi ${escapeHtml(firstName)},</p><p>${escapeHtml(lead)}</p>` +
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#050545;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:bold">Open Venxr People</a></p>` +
    `<p>Log in with <b>${escapeHtml(to)}</b> and the 6-digit code we email you.</p>` +
    `<p style="color:#666;font-size:12px">This mailbox isn't monitored. For help, contact HR.</p></div>`;
  await send(to, name, subject, text, html);
}

export async function sendLoginCode(to: string, name: string, code: string): Promise<void> {
  const firstName = name.split(" ")[0];
  const subject = `${code} is your Venxr People login code`;
  const text =
    `Hi ${firstName},\n\nYour Venxr People login code is ${code}. It works for 10 minutes.\n\n` +
    `If you didn't ask for it, you can ignore this email.\n\nThis mailbox isn't monitored. For help, contact HR.`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#1A1A1A;max-width:420px">` +
    `<p>Hi ${escapeHtml(firstName)},</p><p>Your Venxr People login code is</p>` +
    `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#050545">${code}</p>` +
    `<p>It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p>` +
    `<p style="color:#666;font-size:12px">This mailbox isn't monitored. For help, contact HR.</p></div>`;

  if (mailerMode === "log") {
    if (!config.isTest) console.log(`[dev] Login code for ${to}: ${code}`);
    return;
  }
  await send(to, name, subject, text, html);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Emails the invite to everyone active who was added but never sent one (CSV imports,
 * or a past send that failed). Runs one email at a time in the background so a large
 * import doesn't hold up the request; a person is marked invited only once their email goes.
 */
export async function sendPendingInvites(onlyEmails?: string[]): Promise<number> {
  const { query: q, pool: p } = await import("../db/pool");
  const people = await q<{ id: string; email: string; name: string }>(
    `SELECT id, email, name FROM users
     WHERE status = 'active' AND onboarding_status = 'invited' AND invited_at IS NULL
       AND ($1::text[] IS NULL OR email = ANY($1::text[]))
     ORDER BY name`,
    [onlyEmails ?? null],
  );
  void (async () => {
    for (const u of people) {
      try {
        await sendInvite(u.email, u.name, "invite");
        await p.query("UPDATE users SET invited_at = now() WHERE id = $1", [u.id]);
      } catch (err) {
        console.error(`Invite to ${u.email} failed:`, (err as Error).message);
      }
    }
  })();
  return people.length;
}
