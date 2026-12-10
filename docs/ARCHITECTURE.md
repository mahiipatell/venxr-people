# Venxr People: architecture note

Mahi Patel, Product Engineer · 11 Dec 2026

## Stack and why

| Layer | Choice | Why |
| --- | --- | --- |
| Client | React + Vite + TypeScript PWA, wrapped in Capacitor | One codebase runs on iPhone and Android. The PWA installs from one link with no app store, and a fix deployed on launch day reaches every phone without a reinstall. Capacitor builds the same code as a native Android APK. |
| API | Node + Express 5 + TypeScript | Simple and widely understood. Express 5 sends async errors to one handler, so a bad request can't crash the server. |
| Validation | Zod schemas in `shared/` | The app and the API check requests with the same rules. Malformed input gets a 400, never a 500. |
| Database | PostgreSQL on Supabase (Singapore), plain SQL migrations, `pg` driver | Constraints enforce the rules that must never break (one open session per person, one request per day). No ORM binary to install. Tables live in a private `venxr` schema, out of reach of Supabase's public Data API. |
| Hosting | Render free tier (Singapore, next to the database), Vercel CDN for the app | API and database in the same region, so each query is one short hop. |
| Email | Brevo's HTTPS API | Render's free tier blocks SMTP ports; HTTPS isn't blocked. HR can also show a login code in the app. |
| Monitoring | Sentry, errors only; cron-job.org health ping | Crashes are seen before users report them. The ping keeps Render's free tier awake and emails if the API goes down. |

## Request path

Every request runs through the same chain: **authenticate** (15-minute access token; the user and role are re-read from the database on every request) → **authorise** (role, plus the reporting line for team data) → **validate** (Zod) → **service** (business rules, in a transaction where several writes must succeed together) → one error handler that always returns `{ code, message }`.

## Data model

`users` (role, `manager_id`, gender, probation end, onboarding status) · `locations` (lat, lng, radius, active) · `attendance_sessions` (work date, mode, location, in/out time and coordinates, status, minutes) · `checkout_corrections` · `leave_settings` · `leave_types` · `leave_requests` · `leave_adjustments` · `day_requests` (WFH, women's health WFH, On duty; one row per date) · `holidays` · `notifications` · `policies` + `policy_versions` + `policy_acks` (M6) · `badges` + `badge_awards` (M4) · `expense_claims` (M5, amounts in paise) · `files` (photos, certificates, policy PDFs, receipts; private, signed 10-minute links) · `otp_codes` · `refresh_tokens` · `consents` · `audit_log`.

Balances are **calculated, not stored**: monthly credits from the joining date and probation end, plus carry-over (capped at 3), plus HR adjustments, minus approved leave. Every number can be explained, and changing a rule updates everyone at once.

## Roles

Three stored roles (`superadmin`, `hr`, `employee`). **Manager is derived**: anyone with direct reports, or whom HR ticked "Add as a manager" (`is_manager`). `is_finance` marks Finance, who tick money checks and mark expenses paid. Managers approve for direct reports and see their whole reporting line (a recursive query). Requests go to the direct manager, or up the chain if the manager is on leave today, or to a shared HR queue. A decision is a conditional update (`WHERE status = 'pending'`), so two approvers acting at once can't both win. Women's health WFH is approved automatically and is only ever sent to a manager as "WFH".

## GPS and attendance

- Location is read **once, at the tap** of Check in or Check out, after a one-time consent. Never in the background.
- The phone sends latitude, longitude and accuracy. The **server** measures the distance to the chosen location (haversine) and accepts only inside the radius (100 m by default). Readings worse than 100 m accuracy get "Weak GPS signal" instead of a false rejection.
- An approved WFH or On duty day unlocks check-in from anywhere for that date only.
- A partial unique index allows one open session per person, so double taps and retries can't create two.
- Sessions open 16 hours become Incomplete (0 minutes) until HR approves the reported check-out time.
- All times are stored in UTC; work dates are IST calendar dates.

## Reliability and scale

- CSV import is parsed as a stream, every row checked first, then written in batches of 500 in one transaction. Bad rows are reported by row number; good rows still import. 1,000 rows import in under 0.1 s locally.
- CSV export streams from a database cursor, so memory use stays flat whatever the size.
- Load test (laptop): 200 simultaneous check-ins all succeeded in 0.5 s; Home sustained ~1,000 requests/s, 48 ms median, zero errors. Render's free tier has much less CPU, so expect lower throughput there; 10–100 users is far within it.
- The app shows cached data first, updates optimistically on approve, splits code per screen (111 KB gzipped to start), and lets one error boundary catch any screen that fails.

## Known limits

| Limit | Next step |
| --- | --- |
| A web app can't detect fake-GPS apps | Detect mock locations in the Android build |
| No background location or auto check-out (iPhone web apps can't, and the privacy rule says never) | The missed check-out flow covers it |
| In-app notifications only (push on iPhone needs iOS 16.4+ and an installed PWA) | Add web push |
| No offline check-in; a check-in must reach the server | Queue and verify later |
| Login codes are sent through Brevo from a personal Gmail address (Render's free tier blocks SMTP) | Send from a verified Venxr domain |
| Free tiers: Render sleeps without the ping; Supabase pauses after a week idle; Vercel Hobby is non-commercial | Paid plans if Venxr keeps the app |
| Office pin set on site; festival holiday dates are estimates | HR confirms |
| A manager may notice a WFH day they never approved (women's health) | Every WFH day sends the same neutral note to reduce this |

## P1 modules (added 11 Dec)

- **M7 Org chart:** `/people/org` returns everyone active with their manager; the phone draws the tree (open/close, counts, search, Departments view). Profiles show the full reporting line (recursive query).
- **M6 Policy centre:** HR uploads PDFs (10 MB); text is extracted server-side with pdf.js so search finds words inside PDFs; phones draw pages with pdf.js (Android won't show PDFs inline). A new upload becomes the current version and the old one stays in `policy_versions`. "I have read this" is per version.
- **M4 Badges:** HR defines badges; HR and managers (for their reporting line) award; others nominate, and the nominee's manager (or HR) decides. Feed + profile shelf.
- **M5 Expenses:** Submitted → Approved (manager / HR queue) → Paid (Finance/HR, payment reference) or Rejected with a reason. Each step is a locked conditional update; repeated taps are harmless. Finance/HR list by month and status with CSV export.

Not built (P2): M8 appraisals, M9 goals/KRAs.
