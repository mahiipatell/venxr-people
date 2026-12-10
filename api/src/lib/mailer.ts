// Sends login codes. Two ways, picked by configuration:
//  - Brevo's HTTPS email API (BREVO_API_KEY): works on Render's free tier, which
//    blocks the SMTP ports.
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

export const mailerMode = config.BREVO_API_KEY ? "brevo" : smtp ? "smtp" : "log";

async function send(to: string, name: string, subject: string, text: string, html: string): Promise<void> {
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
  if (!config.isTest) console.log(`[dev] Login code for ${to}: ${code}`);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
