import { NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { ServerLink, useServers } from "../../console/navigation";
import { ACCESS_REVOKED_RECOVERY_DETAIL } from "../../agentDisplayState";
import { Button } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { timestampMillis } from "../../utils";
import { ListRow } from "../../ui/page";
import { canRevoke, KeyState } from "./ServerKeysPage";
import { accessRevoked, retireReasonLabel } from "./serverKeys";

export function ServerKeySheet({
  clientId,
  onAssign,
  onClose,
  onRevoke,
}: {
  clientId: string;
  onAssign: () => void;
  onClose: () => void;
  onRevoke: () => void;
}) {
  const { dashboard } = useConsole();
  const name = useServers().name(clientId);
  const report = dashboard.keyLifecycleReport;
  const client = report?.clients.find(
    (candidate) => candidate.client_id === clientId,
  );
  const connection = dashboard.gatewaySessions.find(
    (session) => session.client_id === clientId && session.status === "active",
  );
  const retired = dashboard.clientKeyRevocations
    .filter((key) => key.client_id === clientId)
    .sort(
      (left, right) =>
        timestampMillis(right.created_at) - timestampMillis(left.created_at),
    );
  return (
    <Sheet
      footer={
        client && (
          <>
            {canRevoke(client) && (
              <Button
                data-align="start"
                onClick={onRevoke}
                variant="quiet-danger"
              >
                Revoke key
              </Button>
            )}
            <Button
              onClick={onAssign}
              variant={accessRevoked(client) ? "primary" : "default"}
            >
              Assign new key
            </Button>
          </>
        )
      }
      onClose={onClose}
      open
      title={client ? name : "Server key"}
    >
      {!report ? (
        dashboard.accessError ? (
          <NotLoaded />
        ) : (
          <LoadingRows label="Loading the key" rows={3} />
        )
      ) : !client ? (
        <Empty title="This server has no key any more">
          It was deleted, or the link is wrong.
        </Empty>
      ) : (
        <div className="stack" data-gap="lg">
          {accessRevoked(client) && (
            <Notice title="Access revoked" tone="bad">
              {ACCESS_REVOKED_RECOVERY_DETAIL}
            </Notice>
          )}
          <Facts
            items={[
              { label: "Server", value: <ServerLink id={clientId} /> },
              {
                label: "Server ID",
                value: <CopyValue label="server ID" value={clientId} />,
              },
              { label: "Key", value: <KeyState client={client} /> },
              accessRevoked(client) &&
                client.latest_revoked_at !== null && {
                  label: "Reason",
                  value: retireReasonLabel(client.latest_revocation_reason),
                },
              client.current_public_key_sha256_hex !== null && {
                label: "Fingerprint",
                value: (
                  <CopyValue
                    label="key fingerprint"
                    value={client.current_public_key_sha256_hex}
                  />
                ),
              },
              {
                label: "Connection",
                value: dashboard.gatewaySessionsError ? (
                  "Connection unknown"
                ) : dashboard.accessLoading ? (
                  "Checking…"
                ) : connection ? (
                  <>
                    {connection.remote_ip ?? "Connected"}, since{" "}
                    <Time value={connection.started_at} />
                  </>
                ) : (
                  "Not connected"
                ),
              },
            ]}
          />
          {dashboard.keyHistoryError && (
            <Notice tone="warn">Retired keys could not be refreshed.</Notice>
          )}
          {retired.length > 0 && (
            <section aria-label="Retired keys" className="stack" data-gap="sm">
              <h3>Retired keys</h3>
              <div className="listRows">
                {retired.map((key) => (
                  <ListRow
                    detail={
                      <span className="code">
                        {key.public_key_sha256_hex.slice(0, 16)}
                      </span>
                    }
                    key={key.id}
                    meta={<Time value={key.created_at} />}
                    title={retireReasonLabel(key.reason)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </Sheet>
  );
}
