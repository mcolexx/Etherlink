import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import "./styles.css";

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
          <div className="max-w-md rounded-3xl border border-white/80 bg-white/85 p-8 text-center shadow-xl">
            <h1 className="text-xl font-semibold text-ink">EtherLink ran into a problem</h1>
            <p className="mt-2 break-words text-sm text-muted">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 min-h-11 cursor-pointer rounded-full bg-accent px-5 text-sm font-medium text-white"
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

const container = document.getElementById("root");
if (!container) throw new Error("root element not found");

createRoot(container).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
