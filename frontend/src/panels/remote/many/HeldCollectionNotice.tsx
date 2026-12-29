import { Fragment } from "react";
import { ServerLink } from "../../../console/navigation";
import { serverCount } from "../../../runTargets";
import { Button } from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { counted } from "../text";
import { ServerNames } from "./ServerNames";
import { othersText, type HeldCollection } from "./useCollect";

const SHOWN = 5;

/** Why a folder was not collected, and what is possible instead. */
export function HeldCollectionNotice({
  held,
  onOthers,
}: {
  held: HeldCollection;
  onOthers: () => void;
}) {
  const { large, others, silent } = held;
  const more = large.length - SHOWN;
  return (
    <Notice
      action={
        others.length > 0 && (
          <Button onClick={onOthers} size="sm">
            {othersText(held)}
          </Button>
        )
      }
      title={
        large.length > 0
          ? "Too many files in this folder"
          : `${serverCount(silent.length)} did not answer`
      }
      tone="warn"
    >
      {large.length > 0 && (
        <p>
          A server can send about 150 files of a folder at once.{" "}
          {large.slice(0, SHOWN).map(({ clientId, size }, index) => (
            <Fragment key={clientId}>
              {index > 0 && ", "}
              <ServerLink id={clientId} /> has{" "}
              {size.more ? "many more" : counted(size.files, "file")}
            </Fragment>
          ))}
          {more > 0 && `, and ${serverCount(more)} more have too many as well`}.
          Choose a folder inside it, or a single file.
        </p>
      )}
      {silent.length > 0 && (
        <p>
          No answer from <ServerNames clientIds={silent} />.{" "}
          {silent.length === 1 ? "It" : "They"} may be busy with another job.
        </p>
      )}
    </Notice>
  );
}
