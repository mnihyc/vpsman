import { useMemo } from "react";
import { lastContactAt } from "../../agentDisplayState";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import { useTabsOfServers, whereToLook } from "../../servers/page/serverTabs";
import type { ServerRow } from "../../servers/serverRow";
import { useServersInState } from "../../servers/useServersInState";
import { followInApp } from "../../ui/controls";
import { Dot, Time, type Tone } from "../../ui/display";
import { alertsNeedingAttention } from "../alerts/alertList";
import { controlPlaneProblems } from "../settings/healthRules";
import { HomeBlock, HomeCalm } from "./HomeBlock";

const LINES_SHOWN = 8;

type AttentionLine = {
  href: string;
  key: string;
  more: number;
  onOpen: () => void;
  reason: string;
  serverId: string | null;
  since: string | null;
  title: string;
  tone: Tone;
};

/**
 * What waits for a person: the control plane first, because its problems can
 * be the cause of the others, then servers with their worst reason.
 */
export function AttentionBlock({
  highlight,
  onHighlight,
  rows,
}: {
  highlight: string | null;
  onHighlight: (id: string | null) => void;
  /** Servers that need attention, worst first. */
  rows: ServerRow[];
}) {
  const { dashboard, scope } = useConsole();
  const { go, href } = useNavigation();
  const tabs = useTabsOfServers();
  const { hrefOf, open } = useServersInState();
  const lines = useMemo<AttentionLine[]>(() => {
    const alerts = alertsNeedingAttention(dashboard.fleetAlerts);
    // Most important first, so the first one of a server is the one to show.
    const alertOf = new Map<string, (typeof alerts)[number]>();
    for (const line of alerts) {
      if (line.clientId && !alertOf.has(line.clientId)) {
        alertOf.set(line.clientId, line);
      }
    }
    const servers = rows.map((row) => {
      const [first] = row.reasons;
      const alert = alertOf.get(row.id);
      const offline =
        first.code === "offline" || first.code === "not_responding";
      const aboutAlert =
        first.code === "critical_alert" || first.code === "warning_alert";
      const [tab, start] = whereToLook(first);
      return {
        href: tabs.href(row.id, tab ?? "overview", start),
        key: row.id,
        more: row.reasons.length - 1,
        onOpen: () => tabs.open(row.id, tab ?? "overview", start),
        // The time beside it already says for how long.
        reason: offline
          ? row.state.label
          : aboutAlert && alert
            ? alert.title
            : first.text,
        serverId: row.id,
        since: offline
          ? lastContactAt(row.server)
          : aboutAlert
            ? (alert?.startedAt ?? null)
            : null,
        title: row.name,
        tone: first.tone,
      };
    });
    const controlPlane = controlPlaneProblems(dashboard.systemDashboard).map(
      (problem) => ({
        href: href("System", "overview", { tab: problem.id }),
        key: problem.id,
        more: 0,
        onOpen: () => go("System", "overview", { tab: problem.id }),
        reason: problem.note,
        serverId: null,
        since: null,
        title: problem.title,
        tone: problem.tone,
      }),
    );
    // Alerts of a server are already part of its reasons.
    const others = scope.active
      ? []
      : alerts
          .filter((line) => line.clientId === null)
          .map((line) => ({
            href: href("Fleet", "alerts", { item: line.id }),
            key: line.id,
            more: 0,
            onOpen: () => go("Fleet", "alerts", { item: line.id }),
            reason: line.note,
            serverId: null,
            since: line.startedAt,
            title: line.title,
            tone: line.tone,
          }));
    return [...controlPlane, ...servers, ...others];
  }, [
    dashboard.fleetAlerts,
    dashboard.systemDashboard,
    go,
    href,
    rows,
    scope.active,
    tabs,
  ]);
  const rest = lines.slice(LINES_SHOWN);
  // An empty list only means "all fine" when everything has been read.
  const unread = [
    !dashboard.fleetAlertsEvidenceAvailable && "Alerts",
    (dashboard.systemDashboardError || !dashboard.systemDashboard) &&
      "The state of the control plane",
  ].filter(Boolean);

  return (
    <HomeBlock
      actions={
        rest.length > 0 &&
        (rest.some((line) => !line.serverId) ? (
          <RouteLink subpage="alerts" view="Fleet">
            {rest.length} more
          </RouteLink>
        ) : (
          <a
            href={hrefOf("attention")}
            onClick={(event) => followInApp(event, () => open("attention"))}
          >
            {rest.length} more
          </a>
        ))
      }
      title="Needs attention"
    >
      {unread.length > 0 && (
        <HomeCalm>
          {dashboard.initialHomeSnapshotPending
            ? "Loading…"
            : `${unread.join(" and ")} could not be read, so something may be missing here.`}
        </HomeCalm>
      )}
      {unread.length === 0 && lines.length === 0 && (
        <HomeCalm>Nothing needs you right now</HomeCalm>
      )}
      {lines.length > 0 && (
        <div className="listRows attentionRows">
          {lines.slice(0, LINES_SHOWN).map((line) => (
            <a
              className="listRow"
              data-highlighted={
                (line.serverId !== null && line.serverId === highlight) ||
                undefined
              }
              href={line.href}
              key={line.key}
              onClick={(event) => followInApp(event, line.onOpen)}
              onMouseEnter={() => onHighlight(line.serverId)}
              onMouseLeave={() => onHighlight(null)}
            >
              <Dot tone={line.tone} />
              <strong>{line.title}</strong>
              <span>
                {line.reason}
                {line.more > 0 && (
                  <span className="muted"> and {line.more} more</span>
                )}
              </span>
              <span className="listRowMeta">
                {line.since && <Time value={line.since} />}
              </span>
            </a>
          ))}
        </div>
      )}
    </HomeBlock>
  );
}
