// A fictional 1,000-person company for load tests and the 1,000-row CSV proof.
// Every demo account uses @demo.venxr.test, so it's easy to remove.
//   npm run seed:demo          create it
//   npm run seed:demo:clear    delete it
// Use on a local or test database, not on the live one.
import { migrate } from "../db/migrate";
import { pool } from "../db/pool";
import { importEmployees } from "../services/importEmployees";
import { seedBase } from "./base";

export const DEMO_DOMAIN = "demo.venxr.test";
export const DEMO_OFFICE = { name: "Demo office (test only)", lat: 18.5204, lng: 73.8567 };

const FIRST = ["Aarav", "Diya", "Kabir", "Ananya", "Vihaan", "Isha", "Arjun", "Meera", "Rohan", "Saanvi", "Aditya", "Kavya", "Ishaan", "Tara", "Neel", "Riya", "Dev", "Anika", "Yash", "Zoya"];
const LAST = ["Sharma", "Patel", "Iyer", "Mehta", "Reddy", "Nair", "Joshi", "Kulkarni", "Desai", "Gupta", "Rao", "Shah", "Menon", "Bose", "Pillai"];
const DEPTS = ["Product", "Engineering", "Media Planning", "Sales", "Finance", "HR", "Design", "Operations"];

/** A CSV of `count` people in a realistic tree: 1 CEO, 8 heads, 40 leads, the rest in teams. */
export function demoCsv(count = 1000): string {
  const lines = ["name,email,designation,department,manager_email,joining_date,employment_type,role,probation_end_date,gender"];
  const email = (i: number) => `person${i}@${DEMO_DOMAIN}`;
  for (let i = 1; i <= count; i++) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
    const dept = DEPTS[i % DEPTS.length];
    let manager = "";
    let title = "Associate";
    if (i === 1) title = "CEO";
    else if (i <= 9) { manager = email(1); title = `Head of ${dept}`; }
    else if (i <= 49) { manager = email(2 + (i % 8)); title = "Team Lead"; }
    else manager = email(10 + (i % 40));
    const joined = `202${4 + (i % 3)}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`;
    const gender = i % 2 === 0 ? "female" : "male";
    lines.push(`${name},${email(i)},${title},${dept},${manager},${joined},full_time,employee,,${gender}`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  await migrate();
  await seedBase();
  if (process.argv.includes("--clear")) {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`%@${DEMO_DOMAIN}`]);
    await pool.query("DELETE FROM locations WHERE name = $1", [DEMO_OFFICE.name]);
    console.log("Demo company removed.");
  } else {
    const started = Date.now();
    const result = await importEmployees(demoCsv(1000), { id: null, role: "superadmin" }, { anyDomain: true });
    await pool.query(
      `INSERT INTO locations (name, type, address, lat, lng, radius_m, active)
       SELECT $1, 'office', 'Test only', $2, $3, 100, true WHERE NOT EXISTS (SELECT 1 FROM locations WHERE name = $1)`,
      [DEMO_OFFICE.name, DEMO_OFFICE.lat, DEMO_OFFICE.lng],
    );
    console.log(`Imported ${result.created + result.updated} demo people in ${Date.now() - started} ms; ${result.failed} rows failed.`);
  }
  await pool.end();
}

if (process.argv[1]?.endsWith("demo.ts")) await main();
