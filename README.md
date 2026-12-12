# Venxr People

**A complete, live HR app — designed, built, tested and shipped in 1.5 days.**

Venxr People is the HR app for [Venxr](https://www.venxr.tech), an AI-powered AdTech company in Pune. It started as a 1.5-day internship assignment: *"build an HR app for attendance, leave and WFH."* Instead of a prototype, it went live: real employees log in, check in at the office, apply for leave, and HR runs the company from it.

> **Why "Venxr People"?** It's Venxr's *people* app: everything about the people who work at Venxr (their attendance, time off, approvals, goals and policies) in one place. "People" is what modern companies call HR: it's about people, not paperwork.

- **Live app:** https://venxr-people.vercel.app
- **Android app:** the `latest-apk` release (built automatically from this repo)
- **API health:** https://venxr-people-api.onrender.com/health

## What makes it stand out

- **Live geofenced attendance.** HR draws the office as a 4-corner boundary on a satellite map. Check-in only works inside it. Step out and the work clock **pauses automatically** with a live "outside for 4:27" timer; walk back in and it **resumes**. Arrive and you're checked in; leave after your shift and you're checked out. Every trip out is logged, and HR sees a day-by-day time log for each employee.
- **Real company policy, enforced in code.** Venxr's actual Leave and WFH policy PDFs became rules: 24 leaves a year usable any time, pro-rata for new joiners, carry-over, Women's health WFH for women only (2 a month, no carry-over), fixed Wednesday WFH, notice periods, sick-leave certificates.
- **Approvals that never get stuck.** One-tap approve with undo. If a manager is on leave, requests go to whoever covers for them; after 2 working days a senior manager can step in, after 3 HR can — always recorded on whose behalf.
- **Everything a company needs.** Expenses with receipts, goals and appraisal cycles, badges, policy library with acknowledgements, org chart, team calendar, bulk CSV onboarding with invite emails, missed check-out fixes, audit log.
- **Web + Android from one codebase.** Installable PWA, plus an Android app with background location tracking.
- **Built to be trusted.** All rules run on the server (the phone only sends readings), password-less email-code login, role-based access, 120+ automated tests against a real Postgres database.

## Built in 1.5 days

| | |
| --- | --- |
| **Time** | ~1.5 days, from assignment brief to a live app used by real employees |
| **Scope** | Employee, manager, HR and super-admin experiences; web and Android |
| **Quality** | 120+ API tests, shared validation between app and server, CI on every push |
| **Design** | Matches the Venxr design prototype screen for screen, light and dark mode |

## Features

| Area | What it does |
| --- | --- |
| Login | Work email + 6-digit code; only people HR has added can sign in. |
| Attendance | Geofenced check-in (circle or 4-corner boundary), automatic pause/resume, auto check-in/out, weekly totals, full time log for HR. |
| Leave | 24 days a year available up front, earned and sick from one balance, half days, mental health, maternity, paternity, unpaid; leave configurator for HR. |
| WFH | Fixed Wednesday WFH, Extended WFH stretches, Women's health WFH (women only), On duty. |
| Approvals | Direct manager, cover when away, senior-manager and HR step-in, reminders, history, undo. |
| Team | Today's board, attendance, calendar, group by lead. |
| Performance | Weighted goals, progress updates, self-review, manager rating, skip-level check, HR appraisal cycles. |
| Company | People directory, reporting line, teams, badges feed, policies with versions and "I have read this". |
| HR admin | Employees, CSV import with invites, locations on a satellite map, leave types, holidays, missed check-outs, approvals view, attendance logs, audit log. |

## Tech stack

| Layer | Choice |
| --- | --- |
| App | React 19, Vite, TypeScript, Tailwind CSS 4, TanStack Query, vite-plugin-pwa |
| Hybrid shell | Capacitor 9 (Android APK) |
| API | Node, Express 5, TypeScript, Zod |
| Shared rules | `shared/`: leave maths, dates, geofence distance and request schemas, used by both app and API |
| Database | PostgreSQL (Supabase, Singapore) with the `pg` driver and plain SQL migrations |
| Hosting | Vercel (app), Render free tier in Singapore (API), cron-job.org keep-alive |
| Email | Brevo HTTPS API for login codes (Gmail SMTP as an option on paid hosting) |
| Monitoring | Sentry (errors only, no personal data) |
| Tests | Vitest + Supertest against a real Postgres; autocannon load test |

## Setup (local)

Needs Node 22+ and PostgreSQL 14+.

```bash
npm install
createdb venxr_dev
cp api/.env.example api/.env        # then edit DATABASE_URL
npm run seed -w api                  # tables + base data (leave types, holidays, policies, locations)
npm run dev:api                      # http://localhost:4000
npm run dev:app                      # http://localhost:5173
```

With `DEV_SHOW_OTP=true` (development only), the login code is shown on screen instead of emailed.

### Sample company (dummy data)

```bash
npm run seed:sample -w api           # 30 fictional people on @venxr.tech / @venanalytics.io + ~4 weeks of activity
npm run seed:sample:clear -w api     # remove it
```

See [`data/sample/README.md`](data/sample/README.md) for who to log in as and which scenarios are built in (pending approvals, escalation past a manager on leave, the HR queue, a missed check-out, women's health privacy, an overdue sick certificate, onboarding states). It refuses to run when `NODE_ENV=production`.

### Seed data

`npm run seed -w api` (also runs on every API start, adding only what's missing):

- Leave settings (2 a month, 1 on probation, 3 carry-over) and the Casual and Sick types
- Maharashtra holidays, Dec 2026 to Oct 2027 (estimated festival dates)
- Seven HR policy templates
- Locations: Venxr Pune office (switched off until its pin is set) and three client sites
- The first super-admin, `sahil@venxr.tech` (from `SUPERADMIN_EMAIL`)

`npm run seed:demo -w api` adds a fictional 1,000-person company (`@demo.venxr.test`) for load tests; `npm run seed:demo:clear -w api` removes it. Use on a local database only.

## Environment files

| File | Use |
|---|---|
| `api/.env` | Local development. Local Postgres, `DEV_SHOW_OTP=true` (codes show on screen). No secrets. |
| `api/.env.production.example` | Every production setting for Render. Put real values in the Render dashboard, never in git. |
| `app/.env` | Local development: `VITE_API_URL=http://localhost:4000`. |
| `app/.env.production.example` | Vercel build settings. These are public, so no secrets. |

`DEV_SHOW_OTP` is ignored when `NODE_ENV=production`.

## Tests

```bash
npm test                             # 13 shared rule tests + 50 API tests against a real Postgres (TEST_DATABASE_URL)
npm run loadtest -w api              # with the API running on the demo company
```

Load test on a laptop: 200 simultaneous check-ins, all succeeded in under 0.5 s; the Home endpoint sustained ~1,000 requests/s with a 48 ms median and no errors.

## Run everything with Docker

```bash
docker compose up --build                            # Postgres + API (:4000) + app (:8080)
docker compose exec api npm run seed:sample:built    # optional: load the sample company
```

`api/Dockerfile` and `app/Dockerfile` build from the repository root. The API image runs as a non-root user, keeps only runtime dependencies, and has a health check on `/health`. The app image serves the PWA through nginx with the same caching rules as `app/vercel.json`. Set `POSTGRES_PASSWORD`, `APP_ORIGIN`, `VITE_API_URL` and the mail settings for anything beyond a laptop.

## First login

A fresh install has exactly one account: **`sahil@venxr.tech`**, a super-admin, created on every start if it's missing. Sahil logs in and then:

1. Sets the real Pune office pin: **More → Office locations → Use my current position**.
2. Adds people in **HR → Employees**, one at a time or by CSV (download the template on that screen).
3. Makes Venxr's HR an HR admin or super-admin.

Everyone else is added by HR inside the app. To use a different first account, set `SUPERADMIN_EMAIL` and `SUPERADMIN_NAME`.

## Email domains

Only Venxr work emails can be added, by form or CSV: `@venanalytics.io` and `@venxr.tech` (`ALLOWED_EMAIL_DOMAINS`, comma-separated; `*` allows any). Other addresses are rejected with a clear message, or reported as bad CSV rows.

## Deploy

- **API (Render):** build `npm ci --include=dev --workspace=api --workspace=shared && npm run build --workspace=api`, start `npm start --workspace=api`. Environment: `NODE_ENV=production`, `DATABASE_URL` (Supabase **session pooler**), `DB_SCHEMA=venxr`, `GMAIL_CLIENT_ID` + `GMAIL_CLIENT_SECRET` + `GMAIL_REFRESH_TOKEN` (login codes sent as a real Gmail message over the Gmail API: no DNS changes needed, see docs/EMAIL-SETUP.md) or `BREVO_API_KEY` + `MAIL_FROM_EMAIL` (needs the sender domain authenticated in Brevo; Render's free tier blocks SMTP ports; on paid hosting `SMTP_USER` + `SMTP_PASS` with a Gmail app password also work), `APP_ORIGIN`, `SUPERADMIN_EMAIL`, `SENTRY_DSN`. Migrations and base data run on start. `JWT_SECRET` is optional; if unset, one is generated and kept in the database.
- **App (Vercel):** root directory `app`; see `app/vercel.json`. Environment: `VITE_API_URL`, `VITE_SENTRY_DSN`.
- **Android:** `.github/workflows/android-apk.yml` builds a debug-signed APK on every push. Set the repository variable `VITE_API_URL`.

## Project structure

```
shared/src/        leave rules, dates, geofence maths, request schemas (+ tests)
api/src/
  db/              pool, migrations (SQL), migrator
  middleware/      authenticate, role checks, error handler
  lib/             tokens, mailer, audit log, notifications, reporting lines, clock
  services/        leave balances and request rules, CSV import
  modules/         one router per area: auth, attendance, leave, days, approvals, team, people, hr, admin, files
  seed/            base data, policies, demo company
api/tests/         API tests and load test
app/src/
  lib/             API client, auth, GPS, formatting, image resize
  components/      Venxr component kit, layout, error boundary
  pages/           Login, Onboarding, Home, Requests, Team, People, More, admin/*
app/android/       Capacitor Android project
docs/              architecture note, how-to-start guide
```

## Built with AI

Built by Mahi Patel (Product Engineer) with Claude as a coding assistant, as the brief allows. Every module is covered by tests and explained in `docs/ARCHITECTURE.md`.
