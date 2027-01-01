import { useEffect, useMemo } from "react";
import { RouteLink } from "../../console/navigation";
import { fromClientMonitoring, historyStart } from "../../monitoring/history";
import { DETAILED_POINTS } from "../../monitoring/historyQuery";
import { useQueryParams } from "../../monitoring/queryState";
import { usePageRange } from "../../monitoring/useFirstRange";
import { useServerHistories } from "../../monitoring/useServerHistories";
import { useHistoryEntryState } from "../../historyEntryState";
import {
  useByteCountFormatter,
  useByteRateFormatter,
} from "../../panelDisplay";
import { trafficPeriodText } from "../../servers/serverWords";
import { useTrafficTime } from "../../servers/useTrafficTime";
import { serverTraffic } from "../../servers/serverTraffic";
import type { ClientMonitoringView } from "../../types";
import { Disclosure } from "../../ui/page";
import { HistoryView, type HistorySection } from "./HistoryView";
import { NO_VALUE } from "./units";

const SECTIONS: readonly HistorySection[] = ["performance", "ping"];

/** Everything measured on one server over time. Fills the page it is put on. */
export function ServerHistory({ clientId }: { clientId: string }) {
  const [params, changeParams] = useQueryParams();
  const { loaded, pinRange, range, setRange, settled } = usePageRange(clientId);
  const section: HistorySection =
    params.get("show") === "ping" ? "ping" : "performance";
  const [hiddenPingIds, setHiddenPingIds] = useHistoryEntryState<string[]>(
    `server-history.${clientId}.hidden-ping`,
    [],
  );
  const ids = useMemo(() => [clientId], [clientId]);
  const histories = useServerHistories({
    ids,
    maxPoints: DETAILED_POINTS,
    projection: section === "ping" ? "ping" : "resources",
    range,
  });
  const entry = histories.entry(clientId);
  const data = useMemo(
    () => (entry.view ? fromClientMonitoring(entry.view) : null),
    [entry.view],
  );
  const now = useTrafficTime({ record: entry.view?.traffic });
  const traffic = serverTraffic(entry.view?.traffic, now);
  const formatBytes = useByteCountFormatter();

  const current = entry.stale ? null : data;
  useEffect(() => {
    if (current) loaded(historyStart(current), current.range.endUnix);
  }, [current, loaded]);

  // One server's hidden targets must not hide lines of the next one.
  useEffect(() => {
    setHiddenPingIds((hidden) =>
      data?.ping
        ? hidden.filter((id) => data.ping?.some((target) => target.id === id))
        : hidden,
    );
  }, [data, setHiddenPingIds]);

  return (
    <HistoryView
      data={settled ? data : null}
      error={entry.error}
      exportPrefix={fileNamePart(clientId)}
      hiddenPingIds={hiddenPingIds}
      loadedAt={entry.loadedAt}
      loading={entry.stale || (!(settled && entry.view) && !entry.error)}
      networkDetail={entry.view && <InterfacesNow view={entry.view} />}
      onHiddenPingIdsChange={setHiddenPingIds}
      onRangeChange={setRange}
      onRefresh={histories.refresh}
      onSectionChange={(next) => {
        pinRange();
        changeParams({ show: next === "ping" ? "ping" : null });
      }}
      pingSetup={
        <>
          Choose what it should check under{" "}
          <RouteLink subpage="ping_targets" view="Observability">
            Ping targets
          </RouteLink>
          .
        </>
      }
      range={range}
      section={section}
      sections={SECTIONS}
      trafficCounted={
        traffic.state !== "not_set_up" && traffic.state !== "unknown"
      }
      trafficNote={trafficPeriodText(
        traffic,
        formatBytes,
        traffic.record?.reset_day,
      )}
    />
  );
}

/** Every interface, also those the server's rules leave out of its totals. */
function InterfacesNow({ view }: { view: ClientMonitoringView }) {
  const formatRate = useByteRateFormatter();
  const formatBytes = useByteCountFormatter();
  const rows = [
    ...view.network_current_detail.map((rate) => ({
      name: rate.interface,
      received: formatRate(rate.rx_bps_avg),
      sent: formatRate(rate.tx_bps_avg),
    })),
    ...view.tunnel_current_detail.map((tunnel) => ({
      name: `${tunnel.interface} (tunnel, since start)`,
      received: counter(tunnel.rx_bytes, formatBytes),
      sent: counter(tunnel.tx_bytes, formatBytes),
    })),
  ].sort((left, right) => left.name.localeCompare(right.name));
  if (rows.length === 0) return null;
  return (
    <div className="histInterfaces">
      <Disclosure
        daily="server.interfaces"
        label="Interfaces now"
        summary={`${rows.length} ${rows.length === 1 ? "interface" : "interfaces"}`}
      >
        <table>
          <caption className="srOnly">Interfaces now</caption>
          <thead>
            <tr>
              <th scope="col">Interface</th>
              <th scope="col">Received</th>
              <th scope="col">Sent</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td className="num">{row.received}</td>
                <td className="num">{row.sent}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Disclosure>
    </div>
  );
}

function counter(
  bytes: number | null,
  format: (value: number) => string,
): string {
  return bytes === null ? NO_VALUE : format(bytes);
}

/** A server id as part of a file name. */
function fileNamePart(value: string): string {
  return (
    value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "server"
  );
}
