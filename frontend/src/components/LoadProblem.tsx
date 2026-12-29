import { useEffect, useState, type ReactNode } from "react";
import { useLoadIssue } from "../console/Messages";
import { errorText } from "../errorText";
import { Button } from "../ui/controls";
import { Empty, Notice } from "../ui/display";

/**
 * Says that something could not be read. What was read before stays on screen,
 * so the words differ. Before the first answer the children are left out: an
 * empty list would claim that there is nothing, which nobody knows yet.
 */
export function LoadProblem({
  available = true,
  busy = false,
  children,
  error,
  missing,
  onRetry,
  what,
}: {
  /** Something was read successfully before. */
  available?: boolean;
  /** It is being read again, whoever asked for it. */
  busy?: boolean;
  /** Everything that needs what was to be read. */
  children?: ReactNode;
  error: string | null;
  /** What the page cannot show until it has been read. */
  missing?: string;
  onRetry: () => unknown;
  /** "schedules", "backups". Without it, one of several things is missing. */
  what?: string;
}) {
  const [trying, setTrying] = useState(false);
  const [failedRetry, setFailedRetry] = useState<string | null>(null);
  useEffect(() => setFailedRetry(null), [error]);
  const title =
    what === undefined
      ? "Not everything could be loaded"
      : available
        ? `Could not refresh the ${what}. The last known ones are shown`
        : `Cannot load the ${what}`;
  const reason = error ? (failedRetry ?? errorText(error)) : null;
  useLoadIssue(title, reason, tryAgain);
  async function tryAgain() {
    if (trying || busy) return;
    setTrying(true);
    setFailedRetry(null);
    try {
      await onRetry();
    } catch (failure) {
      setFailedRetry(errorText(failure));
    } finally {
      setTrying(false);
    }
  }
  return (
    <>
      {error && (
        <div className="pageNotice">
          <Notice
            action={
              <Button
                busy={busy || trying}
                onClick={() => void tryAgain()}
                size="sm"
              >
                Try again
              </Button>
            }
            title={title}
            tone={available ? "warn" : "bad"}
          >
            {!available && missing} {reason}
          </Notice>
        </div>
      )}
      {(available || !error) && children}
    </>
  );
}

/** Instead of "nothing yet", which nobody can know after a failed load. */
export function NotLoaded() {
  return <Empty title="Nothing could be loaded" />;
}
