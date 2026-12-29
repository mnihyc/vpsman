import { useState } from "react";
import { useServers } from "../console/navigation";
import type { LeftOut } from "./serverActions";
import { Button } from "../ui/controls";

/** Names shown before the rest has to be asked for. */
const NAMES_SHOWN = 8;

/** The servers an action is about, by name. */
export function ServerNames({ ids }: { ids: readonly string[] }) {
  const { name } = useServers();
  const [all, setAll] = useState(false);
  const shown = all ? ids : ids.slice(0, NAMES_SHOWN);
  const rest = ids.length - shown.length;
  return (
    <span className="srvNames">
      {shown.map(name).join(", ")}
      {rest > 0 && (
        <>
          {" "}
          <Button onClick={() => setAll(true)} variant="link">
            and {rest} more
          </Button>
        </>
      )}
    </span>
  );
}

/** Who cannot take part, grouped by the reason. */
export function LeftOutNames({ groups }: { groups: readonly LeftOut[] }) {
  return (
    <ul className="srvLeftOut">
      {groups.map(({ reason, servers }) => (
        <li key={reason}>
          <ServerNames ids={servers.map((server) => server.id)} />{" "}
          <span className="muted">({reason})</span>
        </li>
      ))}
    </ul>
  );
}
