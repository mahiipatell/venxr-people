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
