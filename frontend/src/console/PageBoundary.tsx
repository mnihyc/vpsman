import { Component, type ErrorInfo, type ReactNode } from "react";
import { isTransientModuleLoadError } from "../lazyImport";
import { Button } from "../ui/controls";
import { Empty } from "../ui/display";
import { Disclosure } from "../ui/page";

/**
 * Keeps the console usable when one page fails to load or render: the sidebar
 * and header stay, and opening another page clears the error.
 */
export class PageBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("A console page failed to render", error, info);
  }

  componentDidUpdate(previous: { resetKey: string }) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const notLoaded = isTransientModuleLoadError(error);
    return (
      <div className="pageError" role="alert">
        <Empty
          actions={
            <Button onClick={() => window.location.reload()} variant="primary">
              Reload the console
            </Button>
          }
          title={notLoaded ? "This page could not be loaded" : "This page stopped working"}
        >
          {notLoaded
            ? "Part of the console could not be fetched, often because it was updated a moment ago. Reloading gets the current version."
            : "Reload the console to continue. Nothing you had not sent was carried out."}
        </Empty>
        <Disclosure label="Technical details">
          <pre className="code">{error.message}</pre>
        </Disclosure>
      </div>
    );
  }
}
