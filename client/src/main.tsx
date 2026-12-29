// client/src/main.tsx
import React from "react";
import ReactDOM from "react-dom/client";
import * as Sentry from "@sentry/react";
import App from "./App";
import "./index.css";
import { isChunkLoadError, reloadForChunkError, scheduleChunkReloadGuardClear } from "@/lib/chunkLoadError";
import { suppressProtectedLinkTelemetry } from "@/lib/protectedLinkTelemetry";

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: import.meta.env.MODE,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.2,
    // Do not transmit access-bearing link URLs in any browser envelope.
    // Keep normal monitoring and the SDK transport for ordinary routes.
    transport: (options) => {
      const transport = Sentry.makeFetchTransport(options);
      return {
        send(envelope) {
          if (suppressProtectedLinkTelemetry(envelope, window.location.href)) {
            return Promise.resolve({});
          }
          return transport.send(envelope);
        },
        flush(timeout) { return transport.flush(timeout); },
      };
    },
    // Don't send chunk-load errors — we reload for those automatically
    beforeSend(event, hint) {
      if (isChunkLoadError(hint?.originalException)) return null;
      return event;
    },
  });
}

/** A minimal, production-safe error boundary so the app never shows a dead white page */
class GlobalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message?: string }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(err: any) {
    return { hasError: true, message: err?.message || "App crashed" };
  }
  componentDidCatch(error: any, info: any) {
    console.error("GlobalErrorBoundary caught:", error, info);

    if (isChunkLoadError(error) && reloadForChunkError()) {
      return;
    }

    Sentry.captureException(error, { extra: { componentStack: info?.componentStack } });
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: 24,
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial",
        }}>
          <h1 style={{ fontSize: 20, marginBottom: 12 }}>Something went wrong.</h1>
          <p style={{ marginBottom: 16 }}>
            The UI crashed while loading. Try{" "}
            <a href="/feed" style={{ color: "#ea580c", textDecoration: "underline" }}>
              going to the Feed
            </a>{" "}
            or reloading the page.
          </p>
          {this.state.message && (
            <pre style={{
              background: "#f3f4f6",
              padding: 12,
              borderRadius: 8,
              whiteSpace: "pre-wrap"
            }}>
              {this.state.message}
            </pre>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

if (typeof window !== "undefined") {
  // Not cleared at `load` itself: a reload onto a build whose chunk is genuinely broken fires `load` and then fails
  // again, and clearing here is what used to let it reload forever. See CHUNK_RELOAD_GUARD_CLEAR_MS.
  window.addEventListener("load", () => {
    scheduleChunkReloadGuardClear();
  });

  window.addEventListener("error", (event) => {
    if (isChunkLoadError(event.error)) {
      reloadForChunkError();
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    if (isChunkLoadError(event.reason)) {
      reloadForChunkError();
    }
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <GlobalErrorBoundary>
      <App />
    </GlobalErrorBoundary>
  </React.StrictMode>
);
