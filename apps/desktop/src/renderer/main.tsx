import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import "./styles.css";
import { applyTheme, readStoredTheme, syncWindowTheme } from "./theme.js";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("EtherLink renderer error", error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center px-8">
          <div className="el-panel el-squircle max-w-md border border-ink/10 bg-surface p-8">
            <h1 className="font-display text-xl font-semibold tracking-[-0.01em] text-ink">
              EtherLink ran into a problem
            </h1>
            <p className="mt-2 break-words text-sm leading-6 text-muted">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-10 cursor-pointer items-center justify-center rounded-[10px] bg-accent px-4 text-sm font-medium text-white transition-colors duration-150 ease-standard hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              Reload window
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const initialTheme = readStoredTheme();
applyTheme(initialTheme);
syncWindowTheme(initialTheme);

const container = document.getElementById("root");
if (!container) throw new Error("root element not found");

createRoot(container).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
