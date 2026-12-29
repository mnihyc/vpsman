import { ArrowDownUp, Download, Upload } from "lucide-react";
import { useState } from "react";
import {
  JobLink,
  RouteButton,
  ServerLink,
} from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Empty, Meter, Status } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { useRemoteBackground } from "../background";
import type { LocalTransfer } from "./transferManager";
import {
  movingText,
  useLocalTransfers,
  useTransferActions,
  useTransferLook,
} from "./useTransfers";

/** What is on its way right now, and what became of the others. */
export function TransfersButton({ clientId }: { clientId: string }) {
  const [open, setOpen] = useState(false);
  const transfers = useLocalTransfers(clientId);
  const { transfers: manager } = useRemoteBackground();
  const moving = movingText(transfers);
  if (transfers.length === 0 && !open) return null;
  return (
    <>
      <Button icon={ArrowDownUp} onClick={() => setOpen(true)} variant="quiet">
        Transfers{" "}
        {moving && <span className="muted num">{moving}</span>}
      </Button>
      <Sheet
        footer={
          <>
            {transfers.some(({ state }) => ["done", "skipped"].includes(state)) && (
              <Button onClick={() => manager.removeFinished()}>
                Clear finished
              </Button>
            )}
            <RouteButton subpage="transfers" view="Remote Operations">
              All transfers
            </RouteButton>
          </>
        }
        onClose={() => setOpen(false)}
        open={open}
        title="Transfers"
      >
        <TransferRows showServer={false} transfers={transfers} />
      </Sheet>
    </>
  );
}

/** Transfers of this browser, each with its progress and what can be done. */
export function TransferRows({
  showServer,
  transfers,
}: {
  showServer: boolean;
  transfers: readonly LocalTransfer[];
}) {
  if (transfers.length === 0) {
    return <Empty compact title="No transfers from this browser" />;
  }
  return (
    <ul className="remTransfers">
      {transfers.map((transfer) => (
        <TransferRow
          key={transfer.id}
          showServer={showServer}
          transfer={transfer}
        />
      ))}
    </ul>
  );
}

/** One server with its link, or how many there are. */
export function TransferServers({
  clientIds,
}: {
  clientIds: readonly string[];
}) {
  return clientIds.length === 1 ? (
    <ServerLink id={clientIds[0]} />
  ) : (
    <>{clientIds.length} servers</>
  );
}

function TransferRow({
  showServer,
  transfer,
}: {
  showServer: boolean;
  transfer: LocalTransfer;
}) {
  const look = useTransferLook()(transfer);
  const actions = useTransferActions();
  const { doneBytes, fileName, jobId, parted, sizeBytes, state } = transfer;
  const Icon = transfer.direction === "upload" ? Upload : Download;
  const share =
    parted && sizeBytes ? Math.round((doneBytes / sizeBytes) * 100) : null;
  const halted = state === "stopped" || state === "failed";
  return (
    <li aria-label={fileName}>
      <Icon aria-hidden />
      <div>
        <strong>{fileName}</strong>
        <span className="muted">
          {showServer && (
            <>
              <TransferServers clientIds={transfer.clientIds} />{" "}
            </>
          )}
          {transfer.path}
        </span>
        <span className="remTransferState">
          <Status pulse={look.active} tone={look.tone}>
            {look.label}
          </Status>
          {look.detail && <span className="num">{look.detail}</span>}
          {state === "failed" && jobId && (
            <JobLink id={jobId}>Show the job</JobLink>
          )}
        </span>
        {share !== null && !["done", "skipped"].includes(state) && (
          <Meter label={`${share}% of ${fileName}`} tone="accent" value={share} />
        )}
      </div>
      <div className="btnRow">
        {actions.canStop(transfer) && (
          <Button onClick={() => actions.stop(transfer)} size="sm">
            Stop
          </Button>
        )}
        {transfer.resumable && (
          <Button onClick={() => void actions.continue(transfer)} size="sm">
            Continue
          </Button>
        )}
        {halted && !transfer.resumable && (
          <Button onClick={() => void actions.startOver(transfer)} size="sm">
            Start over
          </Button>
        )}
        {(halted || state === "done" || state === "skipped") && (
          <Button
            onClick={() => void actions.remove(transfer)}
            size="sm"
            variant="quiet"
          >
            Remove
          </Button>
        )}
      </div>
    </li>
  );
}
