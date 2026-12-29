import { ServerNames } from "../../components/ServerPicker";
import type { ServerResolution } from "../../hooks/useServerResolution";
import { serverCount } from "../../runTargets";
import {
  keepsSavedServers,
  type ScheduleDraft,
} from "../../schedules/scheduleDraft";
import { sameServers } from "../../schedules/serverLists";
import type { ScheduleRecord } from "../../types";
import { Button, Checkbox } from "../../ui/controls";

type Choice = Pick<ScheduleDraft, "refreshServers" | "servers">;
type Saved = Pick<ScheduleRecord, "selector_expression" | "target_client_ids">;

/** What is wrong with the chosen servers, or null. */
export function serversProblem(
  draft: Choice,
  base: Saved | null,
  resolution: ServerResolution,
): string | null {
  switch (resolution.state) {
    case "none":
      return "Choose at least one server";
    case "invalid":
      return resolution.error;
    case "ready":
      return resolution.servers.length === 0 && !keepsSavedServers(draft, base)
        ? "No server matches this choice"
        : null;
    default:
      // The review asks the control plane again before anything is saved.
      return null;
  }
}

/**
 * Says which servers will be saved. A schedule keeps the list it was saved
 * with, which surprises people who think in tags, so it is always written out.
 */
export function SavedServersNote({
  base,
  draft,
  onRefreshChange,
  resolution,
}: {
  base: Saved | null;
  draft: Choice;
  onRefreshChange: (refresh: boolean) => void;
  resolution: ServerResolution;
}) {
  if (resolution.state === "failed") {
    return (
      <p className="autoHint">
        Cannot check which servers match. {resolution.error}{" "}
        <Button onClick={resolution.retry} size="sm" variant="link">
          Try again
        </Button>
      </p>
    );
  }
  if (resolution.state === "none" || resolution.state === "invalid") {
    return (
      <p className="autoHint">
        The servers that match when you save are the ones it runs on. Servers
        you add or tag later are not included by themselves.
      </p>
    );
  }
  const matching = (
    <ServerNames servers={resolution.servers}>
      {serverCount(resolution.servers.length)}
    </ServerNames>
  );
  const sameChoice =
    base !== null && base.selector_expression.trim() === draft.servers.trim();
  if (!sameChoice) {
    return (
      <p className="autoHint">
        Saves the {matching} that{" "}
        {resolution.servers.length === 1 ? "matches" : "match"} now. Servers you
        add or tag later are not included by themselves.
      </p>
    );
  }
  const saved = base.target_client_ids;
  const outdated =
    resolution.state === "ready" &&
    !sameServers(
      saved,
      resolution.servers.map((server) => server.id),
    );
  return (
    <>
      <p className="autoHint">
        Runs on the saved list of {serverCount(saved.length)}.
        {outdated && <> The same filter now matches {matching}.</>}
      </p>
      {outdated && (
        <Checkbox
          checked={draft.refreshServers}
          label="Save the servers that match now instead"
          onChange={onRefreshChange}
        />
      )}
    </>
  );
}
