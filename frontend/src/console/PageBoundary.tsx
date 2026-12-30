import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button, LinkButton } from "../ui/controls";
import { Empty } from "../ui/display";
import { Disclosure } from "../ui/page";
import { needsFreshDocument } from "./pageImport";

/**
 * Keeps the console usable when one page fails to load or render: the sidebar
 * and header stay, and opening another page clears the error.
 */
export class PageBoundary extends Component<
  {
    children: ReactNode;
    resetKey: string;
    wrapError?: (error: ReactNode) => ReactNode;
  },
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
    const notLoaded = needsFreshDocument(error);
    const failure = (
      <div className="pageError" role="alert">
        <Empty
          actions={
            <>
              {notLoaded && (
                <LinkButton
                  href={window.location.href}
                  rel="noopener"
                  target="_blank"
                  variant="primary"
                >
                  Open in a new tab
                </LinkButton>
              )}
              <Button
                onClick={() => window.location.reload()}
                variant={notLoaded ? "default" : "primary"}
              >
                Reload the console
              </Button>
            </>
          }
          title={
            notLoaded
              ? "This page could not be loaded"
              : "This page stopped working"
          }
        >
          {notLoaded
            ? "Part of the console could not be fetched. Open this address in a new tab to keep transfers and terminals here, or reload when ready."
            : "Reload the console to continue. Check recent jobs before repeating a command."}
        </Empty>
        <Disclosure label="Technical details">
          <pre className="code">{error.message}</pre>
        </Disclosure>
      </div>
    );
    return this.props.wrapError?.(failure) ?? failure;
  }
}
