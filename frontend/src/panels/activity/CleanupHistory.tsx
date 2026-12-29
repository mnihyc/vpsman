import { useEffect, useState } from "react";
import {
  auditNumber,
  auditText,
  auditValue,
  readableCode,
} from "../../auditMetadata";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink } from "../../console/navigation";
import { errorText } from "../../errorText";
import type { AuditLogRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Empty, LoadingRows, Notice, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import type { CleanupTarget } from "./CleanupDialog";
import { countOf, historyKind } from "./historyKinds";
import { cleanupRefusal } from "./RetentionSheet";

const PAGE = 20;

/** A recorded receipt survives reload. Any continuation gets a new preview
 * under the current policy and permissions. */
export function CleanupHistory({
  targets,
  onClose,
  onCheck,
}: {
  targets: CleanupTarget[];
  onClose: () => void;
  onCheck: (target: CleanupTarget) => void;
}) {
  const { queryAuditLogs, operator } = useConsole().dashboard;
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [rows, setRows] = useState<AuditLogRecord[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError(null);
    queryAuditLogs({ q: "history_retention.pruned", offset, limit: PAGE + 1 })
      .then((events) => {
        if (active) setRows(events);
      })
      .catch((reason) => {
        if (active) setError(errorText(reason));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [queryAuditLogs, offset, revision]);
  const receipts = rows
    .slice(0, PAGE)
    .filter((event) => event.action === "history_retention.pruned");
  return (
    <Sheet
      open
      title="Cleanup history"
      onClose={onClose}
      description="Each check previews what remains under the current policy."
      footer={
        <>
          <Button
            disabled={!offset || busy}
            onClick={() => setOffset(offset - PAGE)}
          >
            Newer
          </Button>
          <Button
            disabled={rows.length <= PAGE || busy}
            onClick={() => setOffset(offset + PAGE)}
          >
            Older
          </Button>
        </>
      }
    >
      {busy ? (
        <LoadingRows label="Loading cleanup history" rows={3} />
      ) : error ? (
        <Notice
          tone="bad"
          action={
            <Button onClick={() => setRevision((n) => n + 1)}>Retry</Button>
          }
        >
          {error}
        </Notice>
      ) : !receipts.length ? (
        <Empty title="No cleanups recorded" />
      ) : (
        <div className="stack">
          {receipts.map((event) => {
            const entries = auditValue(event, "domains");
            return (
              <section className="stack" data-gap="sm" key={event.id}>
                <h3>
                  <Time value={event.created_at} /> ·{" "}
                  {auditText(event, "operator_username") ?? "Unknown operator"}
                </h3>
                {Array.isArray(entries) &&
                  entries.map((metadata, index) => {
                    if (
                      !metadata ||
                      typeof metadata !== "object" ||
                      Array.isArray(metadata)
                    )
                      return null;
                    const domain = auditText({ metadata }, "domain");
                    if (!domain) return null;
                    const target = targets.find(
                      (item) => item.kind.domain === domain,
                    );
                    const deleted = auditNumber({ metadata }, "pruned_rows");
                    const status = auditText({ metadata }, "status");
                    return (
                      <div key={domain + index} className="btnRow">
                        <strong>{historyKind(domain).label}</strong>
                        <span>
                          {deleted === null
                            ? "No count"
                            : countOf(deleted, "entry") + " deleted"}{" "}
                          ·{" "}
                          {status === "partial_error"
                            ? "Cleanup stopped"
                            : readableCode(status ?? "unknown")}
                        </span>
                        {target?.kind.removal === "manual" && (
                          <Button
                            size="sm"
                            disabledReason={cleanupRefusal(
                              operator,
                              target.kind,
                              target.policy,
                            )}
                            onClick={() => onCheck(target)}
                          >
                            Check remaining
                          </Button>
                        )}
                      </div>
                    );
                  })}
                <div>
                  <RouteLink view="Audit" subpage="events" item={event.id}>
                    View event
                  </RouteLink>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}
