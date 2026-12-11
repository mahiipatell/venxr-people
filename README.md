# Venxr People

Venxr's HR app: GPS attendance, leave, WFH and On duty requests, approvals, a people directory and HR policies. It runs as one hybrid app on Android and iPhone: an installable PWA from one link, plus an Android APK built from the same code with Capacitor.

- **App:** https://venxr-people.vercel.app
- **API:** https://venxr-people-api.onrender.com (`/health` to check it's up)
- **Android APK:** the `latest-apk` release on GitHub (built automatically on every push)

## Features

| Area | What it does |
| --- | --- |
| Login | Work email + 6-digit code. Only emails HR has added can log in. HR can show a one-time code if the email lands in Junk. |
| Onboarding | Four steps on first login. HR's fields are locked; the employee adds photo, phone, gender and emergency contact. |
| GPS attendance | One-tap check-in inside the office or client-site geofence (100 m), checked on the server. Location is read only at check-in and check-out, after consent. Live hh:mm counter. Check-out from anywhere. |
| Missed check-out | Sessions still open after 16 hours become Incomplete (0 minutes). The employee reports the real time; HR corrects it. |
| Leave | One shared casual/sick balance: 2 days a month (1 on probation), April–March year, up to 3 days carried over. 7-day notice for casual, a document for sick leave over 3 days, half days, no weekends or holidays deducted. |
| WFH, women's health, On duty | 2 WFH days a month (manager approves). 2 extra women's health WFH days for women, approved automatically and shown to managers only as "WFH". On duty for travel and client meetings. |
| Approvals | Direct manager, or the next manager up if they're on leave, or HR. One-tap approve; reject needs a comment. In-app notifications. |
| Team views | Today's board (in office / WFH / On duty / on leave / not in), attendance by day, CSV export, month calendar. Managers see their reporting line; HR sees everyone. |
| HR admin | Employees, CSV import (row-level errors), balance adjustments, leave rules, holidays, missed check-outs, company CSV, audit log. Super-admin: office locations and roles. |
| Policies | Generalised HR policies (templates for HR to confirm), searchable in the app. |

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
