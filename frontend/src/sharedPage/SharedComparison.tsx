import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import { saveBlob } from "../saveBlob";
import { formatShare, pingText } from "../servers/serverWords";
import { formatUptime } from "../telemetryMetrics";
import { Button, Checkbox, followInApp } from "../ui/controls";
import { Time } from "../ui/display";
import { Disclosure } from "../ui/page";
import { formatMoment } from "../utils";
import {
  diskOf,
  memoryOf,
  type SharedSees,
  type SharedServer,
} from "./sharedServer";
import { providerText, SharedStatus } from "./SharedServerCard";

type Column = {
  field: string;
  label: string;
  read: (server: SharedServer) => number | string | null | undefined;
  format?: (value: number) => string;
  extra?: boolean;
  /** When it was measured. Shown beside the last value of an offline server. */
  measuredAt?: (server: SharedServer) => string | null | undefined;
  words?: boolean;
};

/** Keep names and status in every comparison. The table and download use
 * the same explicit fields. Never serialize a card, route or visitor record. */
export function SharedComparison({
  rows,
  matches,
  columns,
  onColumns,
  sees,
  loadedAt,
  hrefFor,
  onOpen,
}: {
  rows: readonly SharedServer[];
  matches: readonly SharedServer[];
  columns?: string[];
  onColumns: (fields: string[] | undefined) => void;
  sees: SharedSees;
  loadedAt: number | null;
  hrefFor: (key: string) => string;
  onOpen?: (key: string) => void;
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const fields: Column[] = [];
  if (sees.identity_context)
    fields.push({
      field: "provider_location",
      label: "Provider and location",
      read: providerText,
      words: true,
    });
  if (sees.resources)
    fields.push(
      {
        field: "cpu_ratio",
        label: "CPU",
        read: (s) => s.card.resources?.cpu_usage_avg,
        format: ratio,
      },
      {
        field: "memory_ratio",
        label: "Memory",
        read: (s) => memoryOf(s.card.resources)?.share,
        format: ratio,
      },
      {
        field: "disk_ratio",
        label: "Disk",
        read: (s) => diskOf(s.card.resources)?.share,
        format: ratio,
      },
      {
        field: "load_1",
        label: "Load (1 min)",
        read: (s) => s.card.resources?.load_1,
        format: (n) => n.toFixed(2),
        extra: true,
      },
      {
        field: "tcp",
        label: "TCP",
        read: (s) => s.card.resources?.tcp_sockets,
        extra: true,
      },
      {
        field: "udp",
        label: "UDP",
        read: (s) => s.card.resources?.udp_sockets,
        extra: true,
      },
    );
  if (sees.network)
    fields.push(
      {
        field: "rx_bps",
        label: "Receiving",
        read: (s) =>
          s.card.network?.rate_expected === false
            ? null
            : s.card.network?.rx_bps,
        format: rate,
        measuredAt: (s) => s.card.network?.observed_at,
      },
      {
        field: "tx_bps",
        label: "Sending",
        read: (s) =>
          s.card.network?.rate_expected === false
            ? null
            : s.card.network?.tx_bps,
        format: rate,
        measuredAt: (s) => s.card.network?.observed_at,
      },
    );
  if (sees.traffic)
    fields.push(
      {
        field: "counted_bytes",
        label: "Traffic used",
        read: (s) =>
          s.card.traffic?.configured ? s.card.traffic.total_bytes : null,
        format: bytes,
      },
      {
        field: "quota_percent",
        label: "Quota used",
        read: (s) => s.traffic.percent,
        format: formatShare,
      },
      {
        field: "received_bytes",
        label: "Measured in",
        read: (s) =>
          s.card.traffic?.configured
            ? s.card.traffic.diagnostic_rx_bytes
            : null,
        format: bytes,
        extra: true,
      },
      {
        field: "sent_bytes",
        label: "Measured out",
        read: (s) =>
          s.card.traffic?.configured
            ? s.card.traffic.diagnostic_tx_bytes
            : null,
        format: bytes,
        extra: true,
      },
    );
  if (sees.ping)
    fields.push({
      field: "ping",
      label: "Ping",
      read: (s) => s.ping && pingText(s.ping),
    });
  if (sees.system_information)
    fields.push(
      {
        field: "os",
        label: "Operating system",
        words: true,
        read: (s) => s.card.system_information?.os_name,
        extra: true,
      },
      {
        field: "uptime_seconds",
        label: "Uptime",
        read: (s) => s.card.system_information?.uptime_secs,
        format: formatUptime,
        extra: true,
      },
    );
  if (sees.billing)
    fields.push({
      field: "price",
      label: "Price",
      words: true,
      read: (s) => (s.card.billing?.disabled ? null : s.card.billing?.display),
      extra: true,
    });
  if (sees.resources || sees.network || sees.traffic || sees.ping)
    fields.push({
      field: "updated_at",
      label: "Last reported",
      read: (s) => s.updatedAt,
      extra: true,
    });
  const visible = fields.filter((col) =>
    columns ? columns.includes(col.field) : !col.extra,
  );
  function toggle(field: string, show: boolean) {
    const keys = new Set(visible.map((col) => col.field));
    if (show) keys.add(field);
    else keys.delete(field);
    onColumns([...keys]);
  }
  function save() {
    if (loadedAt === null) return;
    const report = {
      loaded_at: new Date(loadedAt).toISOString(),
      servers: matches.map((s) => ({
        name: s.name,
        status: statusText(s),
        // Values of an offline server are its last ones.
        updated_at: s.updatedAt,
        ...Object.fromEntries(
          visible.map((col) => [col.field, col.read(s) ?? null]),
        ),
      })),
    };
    saveBlob(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
      "shared-servers.json",
    );
  }
  return (
    <section className="shareComparison" aria-label="Compare servers">
      <div className="shareCompareControls">
        {fields.length > 0 && (
          <Disclosure label="Columns" summary={`${visible.length + 2} shown`}>
            <div className="shareCompareFields">
              {fields.map((col) => (
                <Checkbox
                  key={col.field}
                  label={col.label}
                  checked={visible.includes(col)}
                  onChange={(checked) => toggle(col.field, checked)}
                />
              ))}
            </div>
            <Button size="sm" onClick={() => onColumns(undefined)}>
              Reset columns
            </Button>
          </Disclosure>
        )}
        <Button
          onClick={save}
          disabledReason={
            loadedAt === null ? "Wait for the complete list" : null
          }
        >
          Download JSON ({matches.length.toLocaleString()})
        </Button>
      </div>
      <div
        className="shareCompareScroll"
        role="region"
        aria-label="Comparison columns"
        tabIndex={0}
      >
        <table aria-label="Shared server comparison">
          <thead>
            <tr>
              <th scope="col">Server</th>
              <th scope="col">State</th>
              {visible.map((col) => (
                <th
                  scope="col"
                  className={col.words ? "shareCompareText" : undefined}
                  key={col.field}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((server) => (
              <tr key={server.key}>
                <th scope="row">
                  {onOpen ? (
                    <a
                      data-server={server.key}
                      href={hrefFor(server.key)}
                      onClick={(event) =>
                        followInApp(event, () => onOpen(server.key))
                      }
                    >
                      {server.name}
                    </a>
                  ) : (
                    server.name
                  )}
                </th>
                <td>
                  <SharedStatus server={server} />
                </td>
                {visible.map((col) => {
                  const value = col.read(server);
                  const measuredAt =
                    server.state.key !== "online" && col.measuredAt?.(server);
                  return (
                    <td
                      key={col.field}
                      className={col.words ? "shareCompareText" : undefined}
                    >
                      {value == null ? (
                        <span
                          className="muted"
                          aria-label="Not reported"
                          role="img"
                        >
                          –
                        </span>
                      ) : typeof value === "number" && col.format ? (
                        <>
                          {col.format(value)}
                          {measuredAt && (
                            <span className="muted">
                              {" · "}
                              <Time value={measuredAt} />
                            </span>
                          )}
                        </>
                      ) : col.field === "updated_at" ? (
                        formatMoment(String(value))
                      ) : (
                        value
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function statusText(server: SharedServer): string {
  return [server.state.label, ...server.problems].join(", ");
}
function ratio(amount: number): string {
  return formatShare(amount * 100);
}
