import { useConsole } from "../console/ConsoleContext";
import { Button } from "../ui/controls";
import { Notice } from "../ui/display";

/** Says so while the shown servers are older than they should be. */
export function RefreshProblem() {
  const { agents, dashboard } = useConsole();
  if (dashboard.apiError === null || agents.length === 0) return null;
  return (
    <div className="pageNotice">
      <Notice
        action={
          <Button onClick={() => void dashboard.loadFleet(true)} size="sm">
            Try again
          </Button>
        }
        title="Could not refresh. You see the last known state."
        tone="warn"
      >
        {dashboard.apiError}
      </Notice>
    </div>
  );
}
