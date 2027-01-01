import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { JobLink, useNavigation } from "../../console/navigation";
import { pageForRoute } from "../../console/routes";
import { Button, IconButton, Tooltip } from "../../ui/controls";
import { Empty, Notice, relativeTime, Time } from "../../ui/display";
import { PageSummary } from "../../ui/page";
import { formatClock, formatFullTime } from "../../utils";
import type { ServerAccess } from "./access";
import type { ActionProblem, ServerAction } from "./useServerActions";
import type { Snapshot } from "./useSnapshot";

/**
 * The whole server in a few words beside the title of a tool. The page of a
 * server has its own words there, the same ones on every tab.
 */
export function ToolSummary({ children }: { children: ReactNode }) {
  const { route } = useNavigation();
  return pageForRoute(route).id === "server" ? null : (
    <PageSummary>{children}</PageSummary>
  );
}

/** "Updated 2 min ago" and the button that reads the server again. */
export function Freshness({
  access,
  observedAt,
  onRefresh,
  refreshing,
}: {
  access: ServerAccess;
  observedAt: string | null | undefined;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <span className="remFreshness">
      <span aria-live="polite" className="muted">
        {refreshing ? (
          "Reading the server"
        ) : observedAt ? (
          <Tooltip content={formatFullTime(observedAt)}>
            <span>
              Updated <Time value={observedAt} />
            </span>
          </Tooltip>
        ) : null}
      </span>
      <IconButton
        busy={refreshing}
        disabledReason={access.blocked}
        icon={RefreshCw}
        label={refreshing ? "Refreshing" : "Refresh"}
        onClick={onRefresh}
      />
    </span>
  );
}

/**
 * At most one line above a list about how far it can be trusted: offline,
 * could not refresh, or not possible on this server at all.
 */
export function SnapshotNotices({
  access,
  children,
  recoveryAction,
  observedAt,
  snapshot,
}: {
  access: ServerAccess;
  recoveryAction?: ReactNode;
  /** What is not possible on this server, when that is known. */
  children?: ReactNode;
  observedAt: string | null | undefined;
  snapshot: Pick<
    Snapshot<never>,
    "loadError" | "refresh" | "refreshing" | "refreshProblem" | "reload"
  >;
}) {
  const showing = observedAt
    ? ` Showing what it reported ${relativeTime(observedAt)}, at ${formatClock(observedAt)}.`
    : "";
  if (snapshot.loadError) {
    return (
      <ToolNotice
        action={
          <Button onClick={() => void snapshot.reload()} size="sm">
            Try again
          </Button>
        }
        title="Could not load the list"
        tone="bad"
      >
        {snapshot.loadError}
      </ToolNotice>
    );
  }
  if (!access.reachable) {
    return (
      <ToolNotice title={access.blocked} tone="warn">
        {showing || "This server has not reported anything here yet."}
      </ToolNotice>
    );
  }
  const problem = snapshot.refreshProblem;
  if (problem && !snapshot.refreshing) {
    return (
      <ToolNotice
        action={
          access.blocked === null && (
            <div className="btnRow">
              <Button onClick={() => void snapshot.refresh()} size="sm">
                Try again
              </Button>
              {recoveryAction}
            </div>
          )
        }
        title="Could not refresh"
        tone="warn"
      >
        {problem.text}.{showing}{" "}
        {problem.jobId && <JobLink id={problem.jobId}>Show the job</JobLink>}
      </ToolNotice>
    );
  }
  return children ? <ToolNotice tone="warn">{children}</ToolNotice> : null;
}

/**
 * In place of a list that has never been read. When a notice above says why,
 * and offers to try again, this does not say it a second time.
 */
export function SnapshotEmpty({
  access,
  label,
  snapshot,
}: {
  access: ServerAccess;
  /** "Read the services" */
  label: string;
  snapshot: Pick<Snapshot<never>, "loadError" | "refresh" | "refreshProblem">;
}) {
  if (snapshot.loadError) return null;
  return (
    <Empty
      actions={
        access.reachable &&
        !snapshot.refreshProblem && (
          <Button
            disabledReason={access.blocked}
            onClick={() => void snapshot.refresh()}
          >
            {label}
          </Button>
        )
      }
      title="Nothing read yet"
    />
  );
}

/** Why the last action did not work, until it is dismissed or repeated. */
export function ActionProblemNotice({
  onDismiss,
  onRetry,
  problem,
}: {
  onDismiss: () => void;
  onRetry: (action: ServerAction) => void;
  problem: ActionProblem | null;
}) {
  if (!problem) return null;
  return (
    <ToolNotice
      action={
        <Button onClick={() => onRetry(problem.action)} size="sm">
          Try again
        </Button>
      }
      onDismiss={onDismiss}
      title={problem.action.failed}
      tone="bad"
    >
      {problem.text}{" "}
      {problem.jobId && <JobLink id={problem.jobId}>Show the job</JobLink>}
    </ToolNotice>
  );
}

export function ToolNotice(props: Parameters<typeof Notice>[0]) {
  return (
    <div className="remNotice">
      <Notice {...props} />
    </div>
  );
}
