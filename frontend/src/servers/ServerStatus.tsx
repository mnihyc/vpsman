import { Tooltip } from "../ui/controls";
import { Status } from "../ui/display";
import type { ServerRow } from "./serverRow";

/**
 * A server's state in one phrase: what is wrong with it, or else the state
 * itself. More reasons are counted beside it and listed on hover.
 */
export function ServerStatus({ row }: { row: ServerRow }) {
  const [first, ...others] = row.reasons;
  if (!first) {
    return (
      <Status
        detail={row.state.key === "online" ? null : row.state.detail}
        tone={row.state.tone}
      >
        {row.state.label}
      </Status>
    );
  }
  const hint = (
    <ul className="srvReasons">
      {row.reasons.map((reason) => (
        <li key={reason.code}>
          {reason.detail ? `${reason.text}: ${reason.detail}` : reason.text}
        </li>
      ))}
    </ul>
  );
  return (
    <Tooltip content={hint}>
      <span className="srvStatus">
        <Status tone={first.tone}>{first.text}</Status>
        {others.length > 0 && (
          <span aria-label={`and ${others.length} more`} className="muted num">
            +{others.length}
          </span>
        )}
      </span>
    </Tooltip>
  );
}
