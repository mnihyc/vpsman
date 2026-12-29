import { ServerNames } from "../../servers/ServerNames";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";

/** Ping targets and shared pages keep a list of servers until it is updated. */
export type ServerChange = {
  added: readonly string[];
  /** What the change is about, when there are several. */
  name?: string;
  removed: readonly string[];
  unchanged: number;
};

/** Who comes, who goes and how many stay. */
export function ServerChanges({
  changes,
}: {
  changes: readonly ServerChange[];
}) {
  return (
    <ul className="monChanges">
      {changes.map((change, index) => (
        <li key={change.name ?? index}>
          {change.name && <strong>{change.name}</strong>}
          <dl className="facts">
            {change.added.length > 0 && (
              <>
                <dt>Added ({change.added.length})</dt>
                <dd>
                  <ServerNames ids={change.added} />
                </dd>
              </>
            )}
            {change.removed.length > 0 && (
              <>
                <dt>Removed ({change.removed.length})</dt>
                <dd>
                  <ServerNames ids={change.removed} />
                </dd>
              </>
            )}
            <dt>Unchanged</dt>
            <dd>{serverCount(change.unchanged)}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function serverCount(count: number): string {
  return `${count.toLocaleString("en")} ${count === 1 ? "server" : "servers"}`;
}

/** The saved choice matches other servers than the saved list has. */
export function ServersOutdated({
  onReview,
  reason,
}: {
  onReview: () => void;
  /** Why it cannot be reviewed here. */
  reason: string | null;
}) {
  return (
    <Notice
      action={
        <Button disabledReason={reason} onClick={onReview} size="sm">
          Show the changes
        </Button>
      }
      title="Other servers match now"
      tone="warn"
    >
      Servers were added, removed or tagged since this list was saved.
    </Notice>
  );
}
