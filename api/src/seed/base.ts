// Base data the app needs to work. Runs on every start-up and only adds what's
// missing, so it never overwrites changes HR has made.
import { config } from "../config";
import { isDemo, pool } from "../db/pool";
import { todayIST } from "../lib/clock";
import { POLICIES } from "./policies";

// Maharashtra holidays on working days, Dec 2026 to Mar 2028. Festival dates follow
// the moon and are estimates until the state notification; HR can edit them.
export const HOLIDAYS: [string, string][] = [
  ["2026-12-25", "Christmas"],
  ["2027-01-26", "Republic Day"],
  ["2027-03-10", "Ramzan-Id"],
  ["2027-03-23", "Holi"],
  ["2027-03-26", "Good Friday"],
  ["2027-04-07", "Gudi Padwa"],
  ["2027-04-14", "Dr. Babasaheb Ambedkar Jayanti"],
  ["2027-04-19", "Mahavir Jayanti"],
  ["2027-05-17", "Bakrid"],
  ["2027-05-20", "Buddha Purnima"],
  ["2027-06-16", "Moharum"],
  ["2027-08-25", "Janmashtami"],
  ["2027-10-29", "Diwali"],
];

export async function seedBase(log = console.log): Promise<void> {
  await pool.query("INSERT INTO leave_settings (id) VALUES (1) ON CONFLICT DO NOTHING");

  await pool.query(
    `INSERT INTO leave_types (code, name, notice_days, max_days, half_day_allowed, document_after_days, backdate_days, sort_order)
     VALUES ('casual', 'Casual', 7, 3, true, NULL, 0, 1),
            ('sick', 'Sick', 0, NULL, true, 3, 3, 2)
     ON CONFLICT (code) DO NOTHING`,
  );

  for (const [date, name] of HOLIDAYS) {
    await pool.query("INSERT INTO holidays (date, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", [date, name]);
  }

  for (const p of POLICIES) {
    await pool.query(
      `INSERT INTO policies (slug, title, category, effective_from, body) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (slug) DO NOTHING`,
      [p.slug, p.title, p.category, "2026-12-11", p.body],
    );
    await pool.query(
      `INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body)
       SELECT id, version, title, category, effective_from, body FROM policies WHERE slug = $1
       ON CONFLICT DO NOTHING`,
      [p.slug],
    );
  }

  // Locations: the Pune office pin is set on site; client sites stay off until HR gives addresses.
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM locations");
  if (rows[0].n === 0) {
    await pool.query(
      `INSERT INTO locations (name, type, address, lat, lng, radius_m, active) VALUES
         ('Venxr Pune office', 'office', 'Pune', NULL, NULL, 100, false),
         ('Client site, Mumbai', 'client', '', NULL, NULL, 100, false),
         ('Client site, Bangalore', 'client', '', NULL, NULL, 100, false),
         ('Client site, Gurgaon', 'client', '', NULL, NULL, 100, false)`,
    );
    log("Seeded locations (switched off until a pin is set)");
  }

  // The first super-admin, so someone can log in and set everything else up.
  // (Not in the public demo: no real person's account goes there.)
  if (config.SUPERADMIN_EMAIL && !isDemo()) {
    const res = await pool.query(
      `INSERT INTO users (email, name, designation, department, role, joining_date)
       VALUES ($1, $2, 'Administrator', 'HR', 'superadmin', $3)
       ON CONFLICT (email) DO NOTHING`,
      [config.SUPERADMIN_EMAIL.toLowerCase(), config.SUPERADMIN_NAME, todayIST()],
    );
    if (res.rowCount) log(`Created super-admin ${config.SUPERADMIN_EMAIL}`);
  }
}
