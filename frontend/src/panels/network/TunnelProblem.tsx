import { useMemo, type ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useServers } from "../../console/navigation";
import type { TunnelEnd } from "../../tunnelEnds";
import { cannotPingText } from "../../tunnelReasons";
import type { FleetAlertRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice, Time } from "../../ui/display";
import { formatMoment, timestampMillis } from "../../utils";
import { useOperatorName } from "../alerts/useCurrentAlerts";
import { HeldBackLines } from "../jobs/HeldBack";
import { useHeldBack } from "../jobs/useHeldBack";
import { movedServers, pathOfTunnel, type MovedServer } from "./movedServers";
import type { TunnelActions } from "./tunnelActions";
import { failingSince, type FailingRun } from "./tunnelHistory";
import { useNetworkAccess } from "./useNetworkAccess";
import type { TunnelHistoryData } from "./useTunnelHistory";
import type { TunnelRow } from "./useTunnelRows";

type FailingEnd = { end: TunnelEnd; run: FailingRun };

export type TunnelProblemState = {
  alerts: FleetAlertRecord[];
  failing: FailingEnd[];
  /** Only a mark or an alert has something to say; the tunnel itself is fine. */
  fine: boolean;
  marked: boolean;
  moved: MovedServer[];
};

/** What needs a word on the overview. Null while there is nothing to say. */
export function useTunnelProblem(
  { ends, plan, status }: TunnelRow,
  history: TunnelHistoryData,
): TunnelProblemState | null {
  const { agents, dashboard } = useConsole();
  const alerts = useMemo(() => {
    const targets = [plan.left_client_id, plan.right_client_id].map(
      (clientId) => `${clientId}:${plan.plan.interface_name}`,
    );
    return dashboard.fleetAlerts.filter(
      (alert) =>
        alert.target_kind === "tunnel" &&
        targets.includes(alert.target_id) &&
        alert.lifecycle.state !== "resolved",
    );
  }, [dashboard.fleetAlerts, plan]);
  const marked = (plan.connection_assessment ?? "automatic") !== "automatic";
  const fine = ["healthy", "loading", "off"].includes(status.group);
  if (fine && !marked && alerts.length === 0) return null;
  const failing = ends.flatMap((end): FailingEnd[] => {
    const run =
      end.reach.label === "Ping fails"
        ? failingSince(history.recent, end.clientId, end.reach.observationId)
        : null;
    return run ? [{ end, run }] : [];
  });
  return {
    alerts,
    failing,
    fine,
    marked,
    // Another address on purpose is nobody's business while pings get through.
    moved:
      failing.length > 0 ? movedServers(pathOfTunnel(plan.input), agents) : [],
  };
}

/** What is wrong, since when, and the one thing to do about it. */
export function TunnelProblem({
  actions,
  inTheWay: [left, right],
  problem: { alerts, failing, fine, marked, moved },
  row: { ends, plan, status },
}: {
  actions: TunnelActions;
  inTheWay: InTheWay;
  problem: TunnelProblemState;
  row: TunnelRow;
}) {
  const { name } = useServers();
  const { writeReason } = useNetworkAccess();
  const markedBy = useOperatorName()(plan.connection_assessed_by);
  // Pings cannot get through before both ends have the settings.
  const setUp = status.group !== "working" && !status.resend;
  // Said together with the rest, so that one visit to the server is enough.
  const lines = [
    ...status.lines,
    ...ends
      .filter((end) => end.reach.cannotPing)
      .map((end) => cannotPingText(name(end.clientId))),
  ];
  return (
    <div className="netNotices">
      <Notice
        action={
          status.resend && (
            <Button
              disabledReason={writeReason}
              onClick={() => void actions.sendAgain(plan)}
              size="sm"
            >
              Send again
            </Button>
          )
        }
        title={status.label}
        tone={fine ? "off" : status.tone}
      >
        <div className="netLines">
          {/* What a server is busy with says more than that it is waited for. */}
          {left ?? right ?? <Lines texts={[...new Set(lines)]} />}
          {left && right}
          {setUp && (
            <Lines texts={failingTexts(failing, plan.created_at, name)} />
          )}
          {moved.map(({ clientId, from, to }, index) => (
            <span key={clientId}>
              {name(clientId)} connects from {to}, but this tunnel uses {from}{" "}
              for it.{" "}
              {index === moved.length - 1 && (
                <RouteLink
                  item={plan.id}
                  subpage="tunnel_plans"
                  tab="edit"
                  view="Network"
                >
                  Change the {moved.length > 1 ? "addresses" : "address"}
                </RouteLink>
              )}
            </span>
          ))}
          {marked && (
            <span>
              {plan.connection_assessment_note &&
                `“${plan.connection_assessment_note}” `}
              {markedBy && `by ${markedBy}, `}
              <Time value={plan.connection_assessed_at} />
            </span>
          )}
          {alerts.map((alert) => (
            <span key={alert.id}>
              <RouteLink item={alert.id} subpage="alerts" view="Fleet">
                {alert.title}
              </RouteLink>
              , since {formatMoment(alert.lifecycle.triggered_at)}
            </span>
          ))}
        </div>
      </Notice>
    </div>
  );
}

function Lines({ texts }: { texts: readonly string[] }) {
  return (
    <>
      {texts.map((text) => (
        <span key={text}>{text}</span>
      ))}
    </>
  );
}

/** For each end: the job that has to finish first, or null. */
export type InTheWay = readonly [ReactNode, ReactNode];

/** Settings are only applied while nothing else runs on a server. */
export function useInTheWay([left, right]: TunnelRow["ends"]): InTheWay {
  return [useBusyServer(left), useBusyServer(right)];
}

function useBusyServer(end: TunnelEnd): ReactNode {
  const waits = end.delivery === "queued" && end.jobId !== null;
  // The row is new after every refresh, which is often enough to ask again.
  const held = useHeldBack(end.jobId ?? "", waits ? [end.clientId] : [], end);
  return held.size > 0 ? <HeldBackLines held={held} waiting={1} /> : null;
}

const DAY_MILLIS = 86_400_000;

/** One line when both ends tell the same story, else one for each. */
function failingTexts(
  failing: readonly FailingEnd[],
  createdAt: string,
  name: (clientId: string) => string,
): string[] {
  const texts = failing.map(({ end, run }) =>
    failingText(run, createdAt, failing.length > 1 ? null : name(end.clientId)),
  );
  if (new Set(texts).size < 2) return texts.slice(0, 1);
  return failing.map(
    ({ end }, index) => `${name(end.clientId)}: ${texts[index]}`,
  );
}

function failingText(
  { atLeast, lastGood, since }: FailingRun,
  createdAt: string,
  /** The only end that fails, so that nobody doubts the other one. */
  from: string | null,
): string {
  if (lastGood) {
    return `Failing since ${formatMoment(since)}, last good ping ${formatMoment(lastGood)}.`;
  }
  // Single pings are kept for a day, so for a young tunnel these are all.
  if (atLeast && timestampMillis(since) - timestampMillis(createdAt) < DAY_MILLIS) {
    return `No ping${from ? ` from ${from}` : ""} has got through yet.`;
  }
  return `Failing since ${formatMoment(since)}${atLeast ? " or longer" : ""}.`;
}
