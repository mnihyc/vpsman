import { Fragment, useState } from "react";
import { ServerLink, useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";

const NAMES_SHOWN = 8;

/** Which servers a line is about: the first few, and the rest on request. */
export function ServerNames({ clientIds }: { clientIds: readonly string[] }) {
  const { name } = useServers();
  const [all, setAll] = useState(false);
  const sorted = [...clientIds].sort((left, right) =>
    name(left).localeCompare(name(right), undefined, { numeric: true }),
  );
  // Hiding a single name would take as much room as showing it.
  const cut = !all && sorted.length > NAMES_SHOWN + 1;
  const shown = cut ? sorted.slice(0, NAMES_SHOWN) : sorted;
  return (
    <span className="remNames">
      {shown.map((id, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          <ServerLink id={id} />
        </Fragment>
      ))}
      {cut && (
        <>
          {" "}
          <Button onClick={() => setAll(true)} size="sm" variant="link">
            and {sorted.length - NAMES_SHOWN} more
          </Button>
        </>
      )}
    </span>
  );
}
