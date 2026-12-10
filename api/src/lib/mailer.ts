// Sends login codes through Gmail SMTP (an app password, never the real password).
// Without SMTP settings (local development, tests), the code is printed to the log.
import nodemailer from "nodemailer";
import { config } from "../config";

const transport =
  config.SMTP_USER && config.SMTP_PASS
    ? nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
        pool: true,
        maxConnections: 2,
      })
    : null;

export async function sendLoginCode(to: string, name: string, code: string): Promise<void> {
  if (!transport) {
    if (!config.isTest) console.log(`[dev] Login code for ${to}: ${code}`);
    return;
  }
  const firstName = name.split(" ")[0];
  await transport.sendMail({
    from: `"${config.MAIL_FROM_NAME}" <${config.SMTP_USER}>`,
    to,
    subject: `${code} is your Venxr People login code`,
    text:
      `Hi ${firstName},\n\nYour Venxr People login code is ${code}. It works for 10 minutes.\n\n` +
      `If you didn't ask for it, you can ignore this email.\n\nThis mailbox isn't monitored. For help, contact HR.`,
    html:
      `<div style="font-family:Arial,sans-serif;color:#1A1A1A;max-width:420px">` +
      `<p>Hi ${escapeHtml(firstName)},</p><p>Your Venxr People login code is</p>` +
      `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#050545">${code}</p>` +
      `<p>It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p>` +
      `<p style="color:#666;font-size:12px">This mailbox isn't monitored. For help, contact HR.</p></div>`,
  });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
