// Only Venxr work emails can be added (venanalytics.io and venxr.tech by default).
// Checked on the server whenever HR adds or edits someone, by form or CSV.
import { config } from "../config";

export function isAllowedEmail(email: string): boolean {
  const domains = config.allowedDomains;
  if (domains.length === 0 || domains.includes("*")) return true;
  const domain = email.toLowerCase().split("@")[1] ?? "";
  return domains.includes(domain);
}

export function allowedDomainsText(): string {
  return config.allowedDomains.map((d) => `@${d}`).join(" or ");
}
