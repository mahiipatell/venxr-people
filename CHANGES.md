# P1 modules (11 Dec 2026, early morning)

All four P1 modules from the brief are now built, tested and live:
- **M7 Org chart:** a tree you can open and close, with direct and total report counts, "Find me", search ("Reports to A › B") and a Departments view. Profiles show the full reporting line.
- **M6 Policy centre:** HR admin → Policies lets HR upload a PDF with a title, category and effective date.
  - Each new version is kept in the history.
  - HR can hide or show a policy, and see who has read it.
  - Employees can search for words inside the PDFs, read the pages in the app, open older versions, and tap "I have read this".
  - Everyone is notified when a policy is added or updated.
- **M4 Badges:** HR defines badges with an outlined icon.
  - HR and managers give badges to people in their team, with a citation.
  - Anyone else nominates, and the nominee's manager approves or declines.
  - Badges appear in a company feed and on profiles.
- **M5 Expense claims:**
  - Employees claim with a receipt photo or PDF.
  - The claim goes Submitted → Approved (manager) → Paid (Finance, with a payment reference), or Rejected with a reason. A progress tracker shows each step.
  - Finance and HR see every claim by month and status, with totals and a CSV export.

**Fixes made along the way:**
- Finance people who weren't managers couldn't open Approvals to tick money checks. They can now.
- Search boxes stretched into tall circles on phone screens, and the search box was white in dark mode. Both fixed.
- The Approvals title and the bottom-bar badge now count nominations and claims.
- The sick-leave certificate deadline now uses the app's clock, which fixed a test that failed once the real date changed.

**Tests:** 85 API tests and 13 shared tests pass. A browser walk-through passed with no console errors:
- the claim → approve → pay flow;
- nominate → approve → feed;
- HR creating a badge;
- uploading a PDF, searching inside it, reading it, and "I have read this";
- the org chart and every HR admin page.

A 15-phone simulation (541 requests in 1.6 s, 0 errors, p95 0.3 s) covered check-in, check-out, leave, WFH and the new screens.

# Fixes from the full feature test (10 Dec 2026, late night)

**Add employee (HR):**
- Employee ID can now be typed. If it's left empty, the app gives the next VNX number. A clash shows "VX-901 is already used by someone else" on the field.
- Department is a dropdown of existing departments, with "+ Add a new department" that turns into a text box ("Pick from list" goes back). The same picker is on the Edit form.
- New "Add as a manager" tick: the person gets Approvals and Team straight away, even before anyone reports to them. It also works on Edit, in the "Role: Manager" filter, and in CSV (`is_manager`). Backed by migration 004 (`users.is_manager`).
- CSV import accepts optional `employee_id` and `is_manager` columns. Duplicate or taken IDs are reported per row, and re-importing without an ID keeps the existing one.

**Plain wording for clearances:**
- Finance tick: "Works in Finance. When someone leaves the company, this person confirms that all money is settled (salary, advances, expense claims)."
- Approvals cards read "Money check · Name is leaving" / "Handover check" with buttons "All money is settled" / "Handover is done".
- HR's offboarding page says what each clearance means.

**Bugs found while testing:**
- An unknown HR admin address (an old link like /admin/missed) froze the browser tab: the "go to Employees" redirect was relative, so it looped forever. It now goes to /admin/employees.
- An approval could be lost if the manager closed or switched away from the app during the 5-second Undo window. Pending approvals are now sent the moment the app is hidden or closed, and small writes use keepalive so they finish even as the page closes.

**Tests:** 13 new API tests (tests/features.test.ts) covering:
- login codes for both work domains;
- typed and duplicate employee IDs, new departments, "Add as a manager";
- onboarding with a photo; check-in and check-out; leave apply and cancel;
- WFH approve and notifications; leave policy and location edits;
- CSV IDs.

There are now 72 API tests and 13 shared tests, all passing. A browser walk-through of HR and employee flows also passed with no console errors.

**Login emails to @venxr.tech / @venanalytics.io (needs a settings change, not code):** the server sends these codes and Brevo accepts them, but Microsoft 365 drops them, because the sender address isn't on a domain Brevo has verified for us. See "Fixing work-email delivery" below.

## Fixing work-email delivery
1. In Brevo, go to Senders, Domains & Dedicated IPs → Domains → Add domain `venxr.tech`, and add the DNS records Brevo shows (brevo-code TXT, DKIM, DMARC) where venxr.tech's DNS is managed.
2. In Brevo → Senders, add `no-reply@venxr.tech` as the sender.
3. In Render → venxr-people-api → Environment, set `MAIL_FROM_EMAIL=no-reply@venxr.tech` and save (it redeploys).
4. Ask whoever runs Venxr's Microsoft 365 to release any quarantined "Venxr People login code" emails in Microsoft Defender, and to allow the sender.

Until then, HR can show an employee a login code from their page in HR admin ("Show login code").

# Soft style pass (10 Dec 2026, night)

Applied Sahil's "Venxr People (soft)" canvas. The screens and flows are the same as before; the change is the style layer (soft.css):
- **Calmer type:** titles and buttons use weight 600 instead of 700, page titles are smaller (18px in the top bar), and field labels are 13px.
- **Light top bar:** headers are pale periwinkle (#EEF1FB) with dark text instead of solid navy, with a smaller 24px corner.
- **Softer controls:** the primary button is #3D4396 with a light shadow, and buttons are shorter (48px; the check-in button is 56px). Approve is mint, Reject is a light outline, and selected chips, tabs and the bottom nav pill are pale blue.
- **Lighter surfaces:** softer card shadows, lighter banner backgrounds, a lighter toast, and a page background of #F6F7FB.
- **Inputs:** 48px high with 14px corners, a lighter border and lighter placeholder text. Typed text stays 16px so iPhones don't zoom in on a tap.
- **HR admin:** a white sidebar with a pale highlight, a grey logo and a light header on phones, instead of solid navy.
- **Status bar:** it now matches the light header (dark icons on #EEF1FB) in the web app, the Android app and the iPhone app. It stays navy on the login screen, because the hero there is still navy.
- **Dark mode:** unchanged, as in the canvas; only the sizes and weights follow the soft style.

# Canvas pass 4: matching Sahil's latest boards (10 Dec 2026, evening)

Went through the shared canvas board by board (Main, E02 to E09, M01 to M04, H01) and brought the app in line:
- **Login (Main):** navy hero with floating "You're in", "Leave approved" and "WFH approved" cards and the "Work stuff, minus the admin." headline; it shrinks on the code step. Clearer "we don't know this account" message with a "Use a different account" button. Location consent screen reworded ("One quick thing: location").
- **Onboarding (E02):** new header with a 3-part progress bar, "Step N of 3" and friendlier titles ("Check your details", "Now, a bit about you", "Your emergency person"); rounded footer.
- **Home (E03 to E05):** check-in toast "You're in. Checked in at …". When a setup or missed check-out banner shows, the ring gets smaller and the leave tiles step aside. Blocked location hides the tiles too. Weekly off shows the next shift. Loading shows the full skeleton. Offline shows the saved balance as grey chips.
- **Missed check-out form (E03):** scroll wheel for the time you left, plus an optional note for HR.
- **Apply leave (E06):** "This uses N days." banner wording, and clear red banners when a request is too long or overlaps other leave.
- **WFH (E06b):** picked days show as white chips with a small remove button; legend says "Leave already booked".
- **My requests (E07):** count pills in the tabs, bolder card titles, card-shaped loading skeletons, new empty-state text with Apply leave and Request WFH buttons.
- **Attendance (E08):** legend in one row with counts ("Present 6", "WFH 0", …).
- **Approvals (M01, M02):** "Loading…" and "Couldn't refresh" subtitles, card-shaped skeletons, reasons shown in quotes.
- **HR admin (H01):** smaller header buttons, like the canvas.

Kept on purpose (business rules decided earlier): email code instead of "Continue with Google" (Venxr mail is Microsoft); one shared Leave balance instead of separate Casual and Sick tiles; women's health days stay WFH days that managers see as "WFH"; the gender question stays in onboarding; a sick certificate can still be added up to 2 days later, so it doesn't block sending.

# Dark mode and Appearance setting (10 Dec 2026, from the updated canvas)

The updated Venxr People canvas adds **E09 Dark mode: key screens + Appearance setting**. The rest of the canvas matches the v2 UI already in the app.
- **Appearance sheet:** a moon button on the Profile header opens it, with three choices: Light, Dark, or Match my phone (the default). The choice applies right away and is saved on the phone.
- **Dark theme** for the whole phone app (employee and manager), using the canvas's palette: deep navy background, `#0C0C55` cards and header, sky-blue primary buttons with navy text, a light toast, and tinted status pills, banners, tiles and calendar days.
- The saved choice is applied before the first paint, so there's no white flash. The browser and status-bar colour follows the header.
- The HR admin desktop stays light: dark mode wasn't designed for it.
- The logo is now the real Venxr mark from the canvas, not a placeholder.
- Files: `app/src/lib/theme.ts` (new), `app/src/styles/design.css` (dark tokens and overrides), `app/src/pages/Profile.tsx` (Appearance sheet), `app/src/components/Logo.tsx`, `app/index.html`, and small colour fixes in Home, Team, Attendance, WFH and HR admin.

# UI v2: the AdsGPT-styled canvas (10 Dec 2026, third pass)

All three apps (employee, manager, HR admin) now use the updated Venxr People canvas built on the AdsGPT design system:
- Rounded navy header with the avatar and date on Home ("Hey Tanvi"), floating pill bottom bar with a navy active tab.
- Check-in ring as a dashed outline around a white disc; while working, a green ring fills toward the 9-hour shift.
- Leave left as bento tiles with progress bars, and Apply leave / Request WFH as action tiles.
- Borderless cards with soft shadows, white chips, lavender secondary buttons, status pills with a dot, squircle icons, floating bottom sheets.
- HR admin: floating rounded sidebar with a white active item, pill tabs, uppercase table headers, and the employee ID shown under the name.
All styling lives in `app/src/styles/design.css`; behaviour and data are unchanged.

# Design rebuild (10 Dec 2026, second pass)

The whole app was rebuilt to Sahil's design canvas (21 boards), following the plan in Mahi's build chat.

## Screens
- **Employee (mobile):** Login, location consent, 3-step setup, Home with every check-in state (loading, outside the geofence, weak GPS, location blocked, already in, weekly off/holiday, on leave, offline), location picker sheet, missed check-out form, Apply leave (calendar date sheet, live quote, certificate upload), Request WFH (multi-day calendar, On duty, women's health), My requests (Pending / Approved / Rejected, cancel, add certificate), My attendance calendar with day detail, Notifications, Profile, People, HR policies.
- **Manager:** Approvals with a 5-second Undo, reject sheet, empty and error states, and clearance tasks for people leaving. Team view: Today (tiles, sections, Nudge, "Back Mon"), Attendance by day with CSV export, and a leave calendar with pending and approved counts.
- **HR admin (desktop, works on phones):** Employees (tabs, filters, no-manager banner), Add employee, CSV upload with a preview and an error report before importing, employee page (edit, balance adjust, login code, role, start offboarding), Onboarding tracker (resend invite / reminder), Missed check-outs (approve, edit time, reject), Offboarding with 3 clearances, Leave policy (inline edit with impact check, balance rules, holidays), Locations on a map (super-admin).
- The design kit lives in `app/src/styles/design.css`. Tailwind and lucide were removed.

## Backend added for the design
- Migration `003`: employee IDs (`VNX-0001`), part-time employment type, offboarding with HR / manager / finance clearances, invite and reminder timestamps.
- `/hr/summary`, `/hr/onboarding`, `/hr/employees/:id/invite`, `/hr/offboarding/*`, `/offboarding/tasks`, `/team/nudge/:id`, `/attendance/corrections`, CSV import `?dryRun=1`, opening leave balance (`leave_balance_today`), richer `/attendance/history`.

## Kept from the final PRD where the design differed
- Sign-in is by emailed code (Venxr email is on Microsoft), in the design's layout.
- Casual and sick share one balance; women's health days are WFH (approved at once, managers see "WFH").
- A sick-leave certificate can be added within 2 days instead of blocking the request.

## Environment files
- `api/.env` (local development, no secrets), `api/.env.example`, `api/.env.production.example` (Render + Supabase + Brevo).
- `app/.env`, `app/.env.example`, `app/.env.production.example` (Vercel).

# Changes in this pass (10 Dec 2026)

Reviewed against *Venxr People: build PRD (final)*. The existing P0 build already met nearly every criterion, so this pass fixes what didn't, adds dummy data, and gets the app ready for production.

## Security
- **HR could sign in as a super-admin.** An HR admin could make a one-time login code for any account, a super-admin's included. Now HR admins can make codes only for employees. Codes for HR admins and super-admins come from a super-admin, and nobody can make one for themselves.
- **HR could take over another admin's login** by changing that admin's email. Now only a super-admin can change an admin's email.
- **Work emails only.** People can be added only on `@venanalytics.io` and `@venxr.tech`, in the form and in CSV import. This is set with `ALLOWED_EMAIL_DOMAINS`.

## PRD gaps closed
- **Safe to retry (§9).** Check-in and check-out take an `Idempotency-Key`, and the app sends one per tap. A retry after a timeout or a dropped connection returns the first result, and the app retries such failures itself up to 3 times. If the same approver repeats the same approve or reject, it now succeeds. A different decision still gets "Already approved by …".
- **Contract endpoints (§9).** Added `GET /leave/balance`, `GET /leave/types` and `GET /locations` (active locations only).
- **Sick certificate deadline (§4).** A certificate is due 2 days after applying. The employee sees the due date, and both the employee and the approver see "overdue" once it passes.
- Women's health auto-approval now uses the server clock, so tests can control the time.

## Production
- `docker-compose.yml`, `api/Dockerfile` (non-root, runtime dependencies only, health check), `app/Dockerfile` + `deploy/nginx.conf` (PWA caching, security headers).
- Request log: method, path (IDs masked), status and time. It never logs names, emails, locations or request bodies.
- `.github/workflows/ci.yml` runs on every push: typecheck, all tests against Postgres, builds, and a runtime dependency audit.
- Migration `002`: retry keys, plus indexes for unread notifications, leave by status, and WFH usage per month.

## Dummy data
- `data/sample/`: a 30-person company, a CSV with deliberate errors, and a 1,000-row load-test CSV. See its README.
- `npm run seed:sample -w api` generates about 4 weeks of attendance, leave, WFH and On duty activity, plus corrections, adjustments, notifications and audit entries, all counted from today.

## Tests
- 15 new API tests (`tests/hardening.test.ts`, `tests/sample.test.ts`), for 50 in total, plus 13 shared rule tests. All pass.

## Known and accepted
- `npm audit` flags zod 3 (high: memory use on oversized arrays). Every array in the schemas has a `.max()` and request bodies are capped at 200 KB, so this can't be triggered here. Moving to zod 4 is a breaking change, planned after launch.
- The `tar` advisories come from the Capacitor CLI, a build-time tool only.
- The Docker images weren't built in this environment (no Docker daemon). The same steps were run directly instead: install runtime dependencies only, start from `dist/` in a private schema, and run the bundled sample seed.
