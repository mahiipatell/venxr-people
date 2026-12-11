// Only these email domains can be added (venanalytics.io, venxr.tech and gmail.com by default).
// Checked on the server whenever HR adds or edits someone, by form or CSV.
import { config } from "../config";

export function isAllowedEmail(email: string): boolean {
  const domains = config.allowedDomains;
  if (domains.length === 0 || domains.includes("*")) return true;
  const domain = email.toLowerCase().split("@")[1] ?? "";
  return domains.includes(domain);
}

export function allowedDomainsText(): string {
  const list = config.allowedDomains.map((d) => `@${d}`);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}` : list.join("");
}
