// Crash reporting, loaded only when a DSN is configured and after the app has
// started, so it never slows down the first screen. Errors only, no personal data.
type SentryModule = typeof import("@sentry/react");
let sentry: Promise<SentryModule> | null = null;

export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  sentry = import("@sentry/react").then((S) => {
    S.init({
      dsn,
      environment: import.meta.env.MODE,
      beforeSend(event) {
        delete event.user;
        if (event.request) {
          delete event.request.headers;
          delete event.request.cookies;
          delete event.request.query_string;
        }
        return event;
      },
    });
    return S;
  });
}

export function reportError(err: unknown) {
  sentry?.then((S) => S.captureException(err)).catch(() => {});
}
