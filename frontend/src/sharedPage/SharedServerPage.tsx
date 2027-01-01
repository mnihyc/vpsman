import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import {
  HistoryView,
  type HistorySection,
} from "../components/charts/HistoryView";
import type { ChartRange } from "../components/charts/range";
import { CountryFlag } from "../components/CountryFlag";
import { useHistoryEntryState } from "../historyEntryState";
import { fromPublicDetail, historyStart } from "../monitoring/history";
import { useFirstRange } from "../monitoring/useFirstRange";
import { useByteCountFormatter } from "../panelDisplay";
import { trafficPeriodText } from "../servers/serverWords";
import { Button } from "../ui/controls";
import { Facts, Time, type Fact } from "../ui/display";
import { formatVirtualizationLabel } from "../utils";
import type { SharedLink } from "./requests";
import { swapOf, type SharedSees, type SharedServer } from "./sharedServer";
import {
  providerText,
  SharedServerCard,
  SharedStatus,
} from "./SharedServerCard";
import { useSharedHistory, visibleHistory } from "./useSharedHistory";

/** One shared server: what it is, how it is now, and how it was. */
export function SharedServerPage({
  link,
  onClose,
  onRangeChange,
  onSectionChange,
  range: chosenRange,
  section,
  sees,
  server,
  visitorId,
}: {
  link: SharedLink;
  onClose: () => void;
  onRangeChange: (range: ChartRange) => void;
  onSectionChange: (section: HistorySection) => void;
  /** Null until the visitor chooses one. */
  range: ChartRange | null;
  section: HistorySection;
  sees: SharedSees;
  server: SharedServer;
  visitorId: string | null;
}) {
  const formatBytes = useByteCountFormatter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [hiddenPing, setHiddenPing] = useHistoryEntryState<string[]>(
    `public-monitoring-share.${link.shareId}.${server.key}.hidden-ping`,
    [],
  );
  const sections: HistorySection[] = [];
  if (sees.resources || sees.network || sees.traffic) {
    sections.push("performance");
  }
  if (sees.ping) sections.push("ping");
  const { loaded, range, settled } = useFirstRange(chosenRange, server.key);
  const { entry, refresh } = useSharedHistory({
    link,
    range,
    serverKey: sections.length > 0 ? server.key : null,
    visitorId,
  });
  const primaryName = server.card.primary_ping?.target_name ?? null;
  const data = useMemo(
    () =>
      entry.view
        ? fromPublicDetail(visibleHistory(entry.view, sees), primaryName)
        : null,
    [entry.view, primaryName, sees],
  );
  const current = entry.stale ? null : data;
  const online = server.state.key === "online";
  const facts = serverFacts(server, sees, formatBytes);

  useEffect(() => {
    if (current) loaded(historyStart(current), current.range.endUnix);
  }, [current, loaded]);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [server.key]);

  return (
    <section aria-label={`History of ${server.name}`} className="shareServer">
      <div className="shareServerHead">
        <Button icon={ArrowLeft} onClick={onClose} variant="quiet">
          All servers
        </Button>
        <h2 ref={headingRef} tabIndex={-1}>
          <CountryFlag country={server.country} fallback="none" />
          {server.name}
        </h2>
        <SharedStatus server={server} />
      </div>
      <div className="shareNow">
        <div className="shareCard">
          <SharedServerCard
            described={facts.length > 0}
            detailed
            heading={online ? "Now" : "Last values"}
            sees={sees}
            server={server}
            // An offline server has the time beside its state already.
            status={
              server.updatedAt &&
              (online || server.problems.length > 0) && (
                <span className="muted">
                  Updated <Time value={server.updatedAt} />
                </span>
              )
            }
          />
        </div>
        {facts.length > 0 && (
          <div className="shareCard">
            <h3>About this server</h3>
            <Facts items={facts} />
          </div>
        )}
      </div>
      {sections.length > 0 && (
        <HistoryView
          data={settled ? data : null}
          error={entry.error}
          expected={
            sees.resources
              ? undefined
              : [
                  ...(sees.network ? ["Network"] : []),
                  ...(sees.traffic ? ["Traffic"] : []),
                ]
          }
          // The key is how the page names a server; its start tells it apart.
          exportPrefix={`shared-${server.key.slice(0, 12)}`}
          hiddenPingIds={hiddenPing}
          loadedAt={entry.loadedAt}
          loading={entry.stale || (!(settled && entry.view) && !entry.error)}
          onHiddenPingIdsChange={setHiddenPing}
          onRangeChange={onRangeChange}
          onRefresh={refresh}
          onSectionChange={onSectionChange}
          range={range}
          section={sections.includes(section) ? section : sections[0]}
          sections={sections}
          trafficCounted={server.card.traffic?.configured === true}
          trafficNote={trafficPeriodText(
            server.traffic,
            formatBytes,
            server.card.traffic?.reset_day,
          )}
        />
      )}
    </section>
  );
}

/**
 * What does not change by the minute. Everything the owner shares keeps its
 * place, with a dash when nothing is known, so a gap can be told from a
 * secret.
 */
function serverFacts(
  server: SharedServer,
  sees: SharedSees,
  formatBytes: (bytes: number) => string,
): Fact[] {
  const { resources, system_information: system, traffic } = server.card;
  const facts: Array<Fact | false> = [];
  const add = (label: string, value: string | null | undefined) =>
    facts.push({ label, value: value || <span className="muted">–</span> });
  if (sees.identity_context) add("Provider", providerText(server));
  if (sees.system_information) {
    add("System", system?.os_name);
    add("Kernel", system?.kernel_release);
    add(
      "Machine",
      [
        system?.architecture,
        system?.virtualization &&
          formatVirtualizationLabel(system.virtualization),
      ]
        .filter(Boolean)
        .join(", "),
    );
    add("CPU", system?.cpu_model);
  }
  if (sees.resources) {
    const swap = swapOf(resources);
    add(
      "Swap",
      swap
        ? `${formatBytes(swap.share * swap.total)} of ${formatBytes(swap.total)}`
        : (resources?.swap_sample_count ?? 0) > 0
          ? "None"
          : null,
    );
  }
  if (sees.traffic && traffic?.port_speed) {
    add("Port", traffic.port_speed.display);
  }
  return facts.filter((fact) => fact !== false);
}
