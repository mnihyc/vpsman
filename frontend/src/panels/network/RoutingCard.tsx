import { useState } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import {
  JobLink,
  RouteLink,
  useServers,
} from "../../console/navigation";
import { errorText } from "../../errorText";
import {
  endCostLabel,
  routingModeLabel,
  updaterSourceLabel,
} from "../../tunnelRouting";
import { TUNNEL_SIDES } from "../../tunnelEnds";
import type {
  NetworkOspfUpdatePlanRecord,
  TunnelPlanOspfDispatchRecord,
} from "../../types";
import { Button, HelpTip } from "../../ui/controls";
import { Facts, Notice, Status, Time, toast } from "../../ui/display";
import { Disclosure, Panel } from "../../ui/page";
import { lossPercent, megabits, milliseconds } from "./networkText";
import {
  approvalBlockedReason,
  approvalRequest,
  signApproval,
} from "./routingApproval";
import { ReportNotice, type ActionReport } from "./tunnelActions";
import { useNetworkAccess } from "./useNetworkAccess";
import type { TunnelRow } from "./useTunnelRows";

/** Reads and approves the OSPF cost of one tunnel. */
function useRoutingActions() {
  const { dashboard, privilege } = useConsole();
  const confirm = useConfirm();
  const { name } = useServers();
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<ActionReport | null>(null);

  function reportDispatch(
    dispatch: TunnelPlanOspfDispatchRecord[],
    sent: string,
  ) {
    const missed = dispatch.filter((outcome) => outcome.status !== "queued");
    if (dispatch.length > 0 && missed.length === 0) {
      setReport(null);
      toast({ title: sent, tone: "info" });
      return;
    }
    setReport({
      detail:
        dispatch.length === 0
          ? "The control plane started no job. Try again in a moment."
          : missed
              .map(
                (outcome) =>
                  `${name(outcome.client_id)}: ${outcome.error?.trim() || "the control plane gave no reason"}.`,
              )
              .join(" ")
              .replace(/\.\./g, "."),
      title:
        dispatch.length === 0 || missed.length === dispatch.length
          ? "Neither server was asked"
          : `${name(missed[0].client_id)} was not asked`,
      tone: "warn",
    });
  }

  async function check(planId: string) {
    setChecking(true);
    setReport(null);
    try {
      const response = await dashboard.refreshTunnelPlanOspfStatus(planId);
      reportDispatch(response.dispatch, "Asking both servers for their cost");
    } catch (error) {
      setReport({
        detail: errorText(error),
        retry: { label: "Try again", run: () => void check(planId) },
        title: "The current cost could not be checked",
        tone: "bad",
      });
    } finally {
      setChecking(false);
    }
  }

  async function approve(update: NetworkOspfUpdatePlanRecord, caution: string | null) {
    // Frozen here: later suggestions do not change what is being approved.
    const request = approvalRequest(update);
    const reason = `to set the routing cost of ${update.plan_name}`;
    if (!(await privilege.ensure(reason))) return;
    const [left, right] = [
      name(update.left_client_id),
      name(update.right_client_id),
    ];
    const change = (from: number | null, to: number) =>
      from === null ? `${to}, now unknown` : from === to ? `${to}, unchanged` : `${from} to ${to}`;
    await confirm({
      children: (
        <Disclosure label="Technical details">
          <Facts
            items={[
              { label: "Suggestion", value: <span className="code">{request.recommendation_id}</span> },
              { label: "Tunnel revision", value: request.plan_revision },
              { label: `Command on ${left}`, value: <span className="code">{request.left_adapter_definition_hash}</span> },
              { label: `Command on ${right}`, value: <span className="code">{request.right_adapter_definition_hash}</span> },
              { label: "Based on", value: update.evidence_summary },
            ]}
          />
        </Disclosure>
      ),
      confirmLabel: "Set cost",
      detail: (
        <>
          {caution && (
            <p>
              <strong>{caution}</strong>
            </p>
          )}
          <p>
            Your update command runs on both servers. Traffic may take another
            path right after.
          </p>
        </>
      ),
      items: [
        {
          label: left,
          value: change(
            request.left_current_ospf_cost,
            request.left_desired_ospf_cost,
          ),
        },
        {
          label: right,
          value: change(
            request.right_current_ospf_cost,
            request.right_desired_ospf_cost,
          ),
        },
      ],
      run: async () => {
        const material = await privilege.ensure(reason);
        if (!material) throw new Error("Unlock to set the cost.");
        const response = await dashboard.updateTunnelPlanOspfCost(
          update.plan_id,
          {
            ...request,
            privilege_assertion: await signApproval(update, request, material),
          },
        );
        reportDispatch(response.dispatch, "Setting the new cost");
      },
      title: `Set the routing cost of ${update.plan_name}?`,
      tone: caution ? "warning" : "normal",
    });
  }

  return {
    approve,
    check,
    checking,
    clearReport: () => setReport(null),
    report,
  };
}

export function RoutingCard({ row }: { row: TunnelRow }) {
  const { name } = useServers();
  const { writeReason } = useNetworkAccess();
  const { approve, check, checking, clearReport, report } = useRoutingActions();
  const { plan, routing, update } = row;
  if (!routing || !plan.plan.ospf) {
    return (
      <Panel title={<RoutingTitle />}>
        <p className="muted">
          Off. vpsman leaves the cost of this tunnel alone.{" "}
          <RouteLink
            item={plan.id}
            subpage="tunnel_plans"
            tab="edit"
            view="Network"
          >
            Set it up
          </RouteLink>
        </p>
      </Panel>
    );
  }
  const suggested = update
    ? [update.left_recommended_ospf_cost, update.right_recommended_ospf_cost]
    : null;
  const suggestsChange =
    suggested !== null &&
    (suggested[0] !== plan.left_current_ospf_cost ||
      suggested[1] !== plan.right_current_ospf_cost);
  return (
    <Panel title={<RoutingTitle />}>
      <div className="netRouting">
        <Status detail={routing.detail} pulse={routing.tone === "info"} tone={routing.tone}>
          {routing.label}
        </Status>
        <Facts
          items={[
            ...TUNNEL_SIDES.map((side, index) => {
              const cost = plan[`${side}_current_ospf_cost`];
              const state = endCostLabel(plan[`${side}_ospf_status`]);
              const job = plan[`${side}_ospf_job_id`];
              return {
                label: name(plan[`${side}_client_id`]),
                value: (
                  <span className="netCost num">
                    <b>{cost ?? "?"}</b>
                    {suggestsChange && suggested && (
                      <span className="muted">suggested {suggested[index]}</span>
                    )}
                    {state.tone !== "ok" && (
                      <Status pulse={state.tone === "info"} tone={state.tone}>
                        {job ? (
                          <JobLink id={job}>{state.label}</JobLink>
                        ) : (
                          state.label
                        )}
                      </Status>
                    )}
                  </span>
                ),
              };
            }),
            { label: "Changes", value: routingModeLabel(plan.plan.ospf.mode) },
          ]}
        />
        {routing.caution && <Notice tone="warn">{routing.caution}</Notice>}
        <ReportNotice onDismiss={clearReport} report={report} />
        <div className="btnRow">
          {routing.action === "approve" && update && suggested && (
            <Button
              disabledReason={writeReason ?? approvalBlockedReason(update)}
              onClick={() => void approve(update, routing.caution)}
              variant="primary"
            >
              {suggested[0] === suggested[1]
                ? `Set cost to ${suggested[0]}`
                : `Set cost to ${suggested[0]} and ${suggested[1]}`}
            </Button>
          )}
          <Button
            busy={checking}
            disabledReason={
              writeReason ??
              (plan.enabled ? null : "Turn the tunnel on to check its cost")
            }
            onClick={() => void check(plan.id)}
            tooltip="Runs your read command on both servers. Changes nothing."
            variant={routing.action === "check" ? "primary" : "default"}
          >
            Check now
          </Button>
        </div>
        {routing.action === "setup" && (
          <RouteLink subpage="sources" view="Config">
            Choose an update command for these servers
          </RouteLink>
        )}
        {update && <RoutingDetails row={row} update={update} />}
      </div>
    </Panel>
  );
}

function RoutingTitle() {
  return (
    <>
      Routing cost
      <HelpTip label="routing cost">
        OSPF sends traffic over the path with the lowest total cost. vpsman works
        out a cost from latency, loss, speed and your preference, and sets it
        with your own command.
      </HelpTip>
    </>
  );
}

const CONFIDENCE: Record<string, string> = {
  incomplete_probe: "Pings without a complete answer",
  latency_only: "Pings and the configured bandwidth",
  measured: "Recent pings and speed tests",
  no_recent_observations: "No recent tests, only the planned values",
  throughput_only: "Speed tests only, no recent pings",
};

function RoutingDetails({
  row: { plan },
  update,
}: {
  row: TunnelRow;
  update: NetworkOspfUpdatePlanRecord;
}) {
  const { name } = useServers();
  const { evidence } = update;
  const speed = megabits(evidence.throughput_avg_mbps);
  const recentSpeed = !speed
    ? "No speed measurement in the last 10 minutes"
    : update.confidence === "measured"
      ? `${speed} average, capped at the configured bandwidth for routing`
      : `${speed} average, excluded from this cost`;
  return (
    <Disclosure daily="tunnel.costReasons" label="How it is worked out">
      <Facts
        items={[
          {
            label: "Based on",
            value: CONFIDENCE[update.confidence] ?? update.confidence,
          },
          {
            label: "Latency",
            value: milliseconds(evidence.latency_avg_ms) ?? "Not measured",
          },
          {
            label: "Loss",
            value: lossPercent(evidence.packet_loss_avg_ratio) ?? "Not measured",
          },
          {
            label: "Bandwidth",
            value: `${megabits(evidence.effective_bandwidth_mbps)}${evidence.effective_bandwidth_mbps === evidence.configured_bandwidth_mbps ? "" : `, set to ${megabits(evidence.configured_bandwidth_mbps)}`}`,
          },
          {
            label: "Recent speed tests",
            value: recentSpeed,
          },
          {
            label: "Good tests in a row",
            value: `${evidence.healthy_probe_streak}, automatic changes need ${evidence.required_healthy_probe_streak}`,
          },
          {
            label: "Newest test",
            value: <Time value={evidence.latest_observed_at} />,
          },
          {
            label: "Commands",
            value: (
              <span className="netLines">
                {TUNNEL_SIDES.map((side) => (
                  <span key={side}>
                    {name(plan[`${side}_client_id`])}:{" "}
                    {update[`${side}_adapter_template_name`] ?? "None"}
                    <span className="netAside">
                      {updaterSourceLabel(update[`${side}_updater_source`])}
                    </span>
                  </span>
                ))}
              </span>
            ),
          },
        ]}
      />
    </Disclosure>
  );
}
