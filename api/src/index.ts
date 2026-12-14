// Start-up: crash reporting, database migrations, base data, then the HTTP server.
import * as Sentry from "@sentry/node";
import { config } from "./config";

if (config.SENTRY_DSN) {
  Sentry.init({
    dsn: config.SENTRY_DSN,
    environment: config.NODE_ENV,
    // Privacy: personal data is off by default, and beforeSend strips anything
    // that could identify a person (user, body, headers, cookies, query string).
    tracesSampleRate: 0.1,
    beforeSend(event) {
      delete event.user;
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.headers;
        delete event.request.query_string;
      }
      return event;
    },
  });
}

const { createApp } = await import("./app");
const { migrate } = await import("./db/migrate");
const { seedBase } = await import("./seed/base");
const { closeStaleSessions, autoCheckOut } = await import("./modules/attendance");
const { pool } = await import("./db/pool");

const { initSecret } = await import("./lib/tokens");

await migrate();
await initSecret();
await seedBase();
const { importOfficialPolicies } = await import("./seed/officialPolicies");
await importOfficialPolicies().catch((err) => console.error("Policy import failed:", (err as Error).message));

const { mailerMode, checkGmail } = await import("./lib/mailer");
console.log(`Login codes are sent by: ${mailerMode}`);
void checkGmail();

const app = createApp();
const server = app.listen(config.PORT, () => {
  console.log(`Venxr People API listening on port ${config.PORT}`);
});

// Every 10 minutes: mark forgotten check-outs Incomplete, move requests whose approver is
// on leave to their cover, and remind approvers of requests waiting 2 working days.
const { routeWaiting } = await import("./lib/routing");
const timer = setInterval(() => {
  closeStaleSessions().catch((err) => console.error("closeStaleSessions failed:", err.message));
  routeWaiting().catch((err) => console.error("routeWaiting failed:", err.message));
  autoCheckOut().catch((err) => console.error("autoCheckOut failed:", err.message));
}, 10 * 60 * 1000);

// The public demo (fictional "Lumora Labs", its own schema): build it if it isn't there,
// and wipe and rebuild it every night at 3 AM IST so visitors' changes disappear.
const { demoReady, resetDemo } = await import("./seed/publicDemo");
if (!config.isTest && process.env.PUBLIC_DEMO !== "off") {
  demoReady()
    .then((ok) => (ok ? undefined : resetDemo()))
    .catch((err) => console.error("Demo build failed:", err.message));
  let lastReset = "";
  setInterval(() => {
    const ist = new Date(Date.now() + 330 * 60_000).toISOString();
    const day = ist.slice(0, 10), hour = Number(ist.slice(11, 13));
    if (hour === 3 && lastReset !== day) {
      lastReset = day;
      resetDemo().catch((err) => console.error("Demo reset failed:", err.message));
    }
  }, 5 * 60 * 1000);
}

// Shut down cleanly when Render restarts the service.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    clearInterval(timer);
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}

process.on("unhandledRejection", (err) => {
  Sentry.captureException(err);
  console.error("Unhandled rejection:", err);
});
