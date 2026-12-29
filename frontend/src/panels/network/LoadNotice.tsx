import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { formatClock } from "../../utils";

/** What a list says below this notice while it has no answer yet. */
export const NOT_LOADED = "Nothing to show";

/** A failed load says so once, and never hides data that is still useful. */
export function LoadNotice({
  error,
  loadedAt,
  onRetry,
  what,
}: {
  error: string | null;
  /** When the data on screen arrived. Null when there is none. */
  loadedAt: number | null | undefined;
  onRetry: () => void;
  /** Completes "... could not be loaded". */
  what: string;
}) {
  if (!error) return null;
  // "The tunnels could not be loaded" does not need "Tunnels:" once more.
  const named = `${what.replace(/^The /, "")}: `;
  const reason =
    !loadedAt && error.toLowerCase().startsWith(named)
      ? error.slice(named.length)
      : error;
  return (
    <Notice
      action={
        <Button onClick={onRetry} size="sm">
          Try again
        </Button>
      }
      title={
        loadedAt
          ? `Could not refresh. Showing ${formatClock(new Date(loadedAt).toISOString())}`
          : `${what} could not be loaded`
      }
      tone={loadedAt ? "warn" : "bad"}
    >
      {reason}
    </Notice>
  );
}
