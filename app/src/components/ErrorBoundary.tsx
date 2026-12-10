// If a screen ever throws, the person sees a friendly card instead of a blank app,
// and the error goes to Sentry (without personal data).
import { Component, type ReactNode } from "react";
import { reportError } from "../lib/sentry";

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    reportError(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="font-heading text-xl font-bold text-navy">Something went wrong on this screen</p>
        <p className="mt-2 text-sm text-muted">It's been reported. Reload to carry on; nothing you saved is lost.</p>
        <button className="mt-6 h-12 rounded-full bg-navy px-6 font-bold text-white" onClick={() => location.assign("/")}>
          Reload the app
        </button>
      </div>
    );
  }
}
