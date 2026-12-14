// The Express app: security headers, CORS, body limits, then the routes.
// Every protected route passes authenticate → role check → input validation → service.
import { inDemo } from "./db/pool";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import { config } from "./config";
import { pool } from "./db/pool";
import { authenticate, requireHR, requireSuperadmin } from "./middleware/auth";
import { errorHandler, notFoundHandler } from "./middleware/errors";
import { authRouter } from "./modules/auth";
import { meRouter, peopleRouter } from "./modules/people";
import { attendanceRouter } from "./modules/attendance";
import { leaveRouter } from "./modules/leave";
import { daysRouter } from "./modules/days";
import { approvalsRouter } from "./modules/approvals";
import { teamRouter } from "./modules/team";
import { feedbackRouter, notificationsRouter, locationsRouter } from "./modules/misc";
import { hrPoliciesRouter, policiesRouter } from "./modules/policyCentre";
import { badgesRouter, hrBadgesRouter } from "./modules/badges";
import { expensesRouter } from "./modules/expenses";
import { hrRouter } from "./modules/hr";
import { performanceRouter } from "./modules/performance";
import { hrApprovalsRouter } from "./modules/hrApprovals";
import { adminRouter } from "./modules/admin";
import { hrExtraRouter, offboardingRouter } from "./modules/hrExtra";
import { filesRouter } from "./modules/files";

/** The public demo site. */
export const DEMO_ORIGIN = "https://venxr-people-demo.vercel.app";

export function createApp() {
  const app = express();
  // The public demo: /demo/... runs the same API against the demo schema (a fictional
  // company), so the real data is never reachable from it.
  app.use((req, _res, next) => {
    if (req.url === "/demo" || req.url.startsWith("/demo/")) {
      req.url = req.url.slice(5) || "/";
      return inDemo(() => next());
    }
    next();
  });
  app.set("trust proxy", 1); // Render sits behind a proxy; needed for correct client IPs in rate limits.
  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(
    cors({
      origin: (origin, cb) => {
        // No origin = same-origin, curl, or the Capacitor Android app (https://localhost).
        if (!origin || config.allowedOrigins.includes(origin) || origin === DEMO_ORIGIN || origin === "https://localhost" || origin === "capacitor://localhost") {
          cb(null, true);
        } else {
          cb(null, false);
        }
      },
      maxAge: 86_400,
    }),
  );
  app.use(compression());
  if (!config.isTest) {
    // One line per request: method, route path (no query string, no body), status, time.
    // No names, emails or locations ever reach the log.
    app.use((req, res, next) => {
      const started = process.hrtime.bigint();
      res.on("finish", () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const full = req.originalUrl.split("?")[0];
        if (full === "/health" && res.statusCode === 200) return;
        const path = full.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id");
        console.log(`${req.method} ${path} ${res.statusCode} ${ms.toFixed(0)}ms`);
      });
      next();
    });
  }
  app.use(express.json({ limit: "200kb" }));

  app.get("/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.use("/auth", authRouter);
  app.use("/files", filesRouter); // signed links, no login header (used in <img src>)

  app.use(authenticate);
  app.use("/me", meRouter);
  app.use("/people", peopleRouter);
  app.use("/attendance", attendanceRouter);
  app.use("/leave", leaveRouter);
  app.use("/days", daysRouter);
  app.use("/approvals", approvalsRouter);
  app.use("/team", teamRouter);
  app.use("/policies", policiesRouter);
  app.use("/notifications", notificationsRouter);
  app.use("/locations", locationsRouter);
  app.use("/hr/approvals", requireHR, hrApprovalsRouter);
  app.use("/hr", requireHR, hrRouter);
  app.use("/hr", requireHR, hrExtraRouter);
  app.use("/hr", requireHR, hrPoliciesRouter);
  app.use("/hr", requireHR, hrBadgesRouter);
  app.use("/badges", badgesRouter);
  app.use("/expenses", expensesRouter);
  app.use("/performance", performanceRouter);
  app.use("/feedback", feedbackRouter);
  app.use("/offboarding", offboardingRouter);
  // Office locations are HR's to manage; changing someone's admin role stays super-admin only (checked in the route).
  app.use("/admin", requireHR, adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
