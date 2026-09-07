import { Component, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Catches synchronous render/lifecycle errors anywhere in the app tree
 * below it and shows a minimal, safe fallback instead of a blank or
 * crashed window.
 *
 * The fallback deliberately renders only plain HTML elements (styled
 * with the app's existing Tailwind design tokens, which are loaded as
 * plain CSS independent of any component) rather than reusing app
 * components such as Button or Card — those live in the same tree that
 * just failed, so the fallback must not depend on them.
 *
 * Nothing here is logged, in development or production: the caught
 * error may reflect application state, and there is no safe way to
 * summarize it without risking exposure of that state.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background p-8 text-center text-foreground">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <p role="status" className="max-w-md text-sm text-muted-foreground">
          The app could not display this screen. Reloading usually fixes
          this.
        </p>
        <button
          type="button"
          ref={(node) => node?.focus()}
          onClick={this.handleReload}
          className="mt-1 inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Reload App
        </button>
        <p className="max-w-sm text-xs text-muted-foreground">
          If reloading does not help, close and reopen the app.
        </p>
      </div>
    );
  }
}
