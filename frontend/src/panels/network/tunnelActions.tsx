import { useMemo, useState, type ReactNode } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { saveBlob } from "../../saveBlob";
import type {
  RuntimeConfigDispatchRecord,
  TunnelPlanEvidenceScope,
  TunnelPlanRecord,
  TunnelPlanRevisionTarget,
} from "../../types";
import { Button } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { plural } from "./networkText";
import {
  tunnelCredentialRotationError,
  tunnelPlanDeleteError,
} from "./tunnelErrors";

/** What an action left behind that needs reading. Plain success is a toast. */
export type ActionReport = {
  detail?: ReactNode;
  retry?: { label: string; run: () => void };
  title: string;
  tone: "bad" | "warn";
};

export function ReportNotice({
  onDismiss,
  report,
}: {
  onDismiss: () => void;
  report: ActionReport | null;
}) {
  if (!report) return null;
  return (
    <Notice
      action={
        report.retry && (
          <Button onClick={report.retry.run} size="sm">
            {report.retry.label}
          </Button>
        )
      }
      onDismiss={onDismiss}
      title={report.title}
      tone={report.tone}
    >
      {report.detail}
    </Notice>
  );
}

/**
 * Everything that changes a tunnel after it exists. Each action asks first,
 * because it touches live servers or deletes for good, and sends exactly the
 * tunnels and revisions that were shown.
 */
export function useTunnelActions({
  onDeleted,
}: { onDeleted?: (planId: string) => void } = {}) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const { byId, name } = useServers();
  const [report, setReport] = useState<ActionReport | null>(null);

  return useMemo(() => {
    const both = (plan: TunnelPlanRecord) =>
      `${name(plan.left_client_id)} and ${name(plan.right_client_id)}`;

    /** Offline servers get the change later; say so before it is confirmed. */
    const offlineNote = (plans: TunnelPlanRecord[]) => {
      const offline = [
        ...new Set(
          plans.flatMap((plan) => [plan.left_client_id, plan.right_client_id]),
        ),
      ].filter((id) => byId.has(id) && byId.get(id)?.status !== "online");
      if (offline.length === 0) return null;
      return (
        <p>
          <strong>
            {offline.length === 1
              ? `${name(offline[0])} is not connected`
              : `${offline.length} servers are not connected`}
          </strong>{" "}
          and will get this when {offline.length === 1 ? "it is" : "they are"}{" "}
          back
          {offline.length > 1 ? `: ${offline.map(name).join(", ")}` : ""}.
        </p>
      );
    };

    async function switchTunnels(
      plans: TunnelPlanRecord[],
      enabled: boolean,
      again: boolean,
    ) {
      if (plans.length === 0) return;
      const targets = plans.map(revisionTarget);
      const what =
        plans.length === 1 ? plans[0].name : plural(plans.length, "tunnel");
      const verb = again ? "Send again" : enabled ? "Turn on" : "Turn off";
      const routed = plans.some((plan) => plan.plan.ospf);
      await confirm({
        children: (
          <>
            {offlineNote(plans)}
            <TunnelNames plans={plans} />
          </>
        ),
        confirmLabel:
          plans.length === 1 ? verb : `${verb} ${plural(plans.length, "tunnel")}`,
        detail: again
          ? enabled
            ? `${both(plans[0])} get the saved settings once more. Nothing else changes.`
            : `${both(plans[0])} are asked once more to remove the tunnel.`
          : enabled
            ? `${plans.length === 1 ? both(plans[0]) : "Both servers of each tunnel"} get the settings now.${routed ? " Its routing cost has to be confirmed again before it can change." : ""}`
            : `${plans.length === 1 ? `The tunnel is removed from ${both(plans[0])}` : "The tunnels are removed from their servers"} and traffic through ${plans.length === 1 ? "it" : "them"} stops. The settings stay saved here.${routed ? " The routing cost that is set now stays in the routing daemon." : ""}`,
        run: async () => {
          const response = await dashboard.setTunnelPlanEnabled(targets, enabled, again);
          const refused = response.outcomes.filter(
            (outcome) => outcome.status === "rejected",
          );
          const accepted = targets.length - refused.length;
          const names = new Map(plans.map((plan) => [plan.id, plan.name]));
          const undelivered = undeliveredText(response.sync, name);
          if (refused.length === 0 && !undelivered) {
            setReport(null);
            toast({
              title: again
                ? `${what} queued for another attempt`
                : `${what} turned ${enabled ? "on" : "off"}`,
            });
            return;
          }
          const reasons = refused
            .map(
              (outcome) =>
                `${names.get(outcome.plan_id) ?? outcome.plan_id}: ${refusal(outcome.error_code)}.`,
            )
            .join(" ");
          setReport({
            detail: [reasons, undelivered].filter(Boolean).join(" "),
            title:
              refused.length === 0
                ? `${what} saved, but not sent to every server`
                : accepted === 0
                  ? `${what} not changed`
                  : `${accepted} of ${plural(targets.length, "tunnel")} turned ${enabled ? "on" : "off"}`,
            tone: "warn",
          });
        },
        title: `${verb} ${what}?`,
        tone: enabled ? "normal" : "danger",
      });
    }

    async function clearResults(
      plans: TunnelPlanRecord[],
      scope: TunnelPlanEvidenceScope,
    ) {
      if (plans.length === 0) return;
      const targets = [...plans]
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(revisionTarget);
      const what =
        plans.length === 1 ? plans[0].name : plural(plans.length, "tunnel");
      const kind = scope === "speedtest" ? "speed tests" : "test results";
      await confirm({
        children: <TunnelNames plans={plans} />,
        confirmLabel: `Clear ${kind}`,
        detail:
          scope === "speedtest"
            ? "All speed tests are deleted for good, also those from earlier settings. Pings, status checks and jobs stay, and the tunnel keeps running."
            : "All pings, status checks and speed tests are deleted for good, also those from earlier settings. Jobs stay and the tunnel keeps running. New pings arrive by themselves.",
        run: async () => {
          const outcome = await dashboard.clearTunnelPlanEvidence(targets, scope);
          setReport(
            outcome.refresh_warnings.length === 0
              ? null
              : {
                  detail: outcome.refresh_warnings.join(" "),
                  title: "Results cleared, but this page could not refresh",
                  tone: "warn",
                },
          );
          toast({
            title: `${plural(outcome.cleared_observation_count, scope === "speedtest" ? "speed test" : "result")} cleared`,
          });
        },
        title: `Clear the ${kind} of ${what}?`,
        tone: "danger",
      });
    }

    async function rotateKeys(plan: TunnelPlanRecord) {
      await confirm({
        children: offlineNote([plan]),
        confirmLabel: "Replace keys",
        detail: plan.enabled
          ? `${both(plan)} get new keys. The tunnel drops for a moment until both have them.`
          : "Both servers get new keys the next time the tunnel is turned on.",
        run: async () => {
          let response;
          try {
            response = await dashboard.rotateTunnelPlanCredentials(
              revisionTarget(plan),
            );
          } catch (error) {
            throw new Error(tunnelCredentialRotationError(error));
          }
          const undelivered = undeliveredText(response.sync, name);
          setReport(
            undelivered
              ? {
                  detail: undelivered,
                  title: "New keys saved, but not sent to both servers",
                  tone: "warn",
                }
              : null,
          );
          if (!undelivered) toast({ title: "Keys replaced" });
        },
        title: `Replace the keys of ${plan.name}?`,
        tone: "danger",
      });
    }

    async function remove(plan: TunnelPlanRecord) {
      const removed = await confirm({
        children: offlineNote([plan]),
        confirmLabel: "Delete tunnel",
        detail: `The tunnel leaves the list right away and is removed from ${both(plan)}.${plan.plan.ospf ? " The routing cost that is set now stays in the routing daemon." : ""} Who did what stays in Activity.`,
        run: async () => {
          let response;
          try {
            response = await dashboard.deleteTunnelPlan(revisionTarget(plan));
          } catch (error) {
            throw new Error(tunnelPlanDeleteError(error));
          }
          const undelivered = undeliveredText(response.sync, name);
          toast(
            undelivered
              ? {
                  detail: `${undelivered} They remove it when they connect again.`,
                  title: "Tunnel deleted, but a server was not told yet",
                  tone: "warn",
                }
              : { title: "Tunnel deleted" },
          );
        },
        title: `Delete ${plan.name}?`,
        tone: "danger",
      });
      if (removed) onDeleted?.(plan.id);
    }

    async function exportJson(plan: TunnelPlanRecord) {
      try {
        const exported = await dashboard.exportTunnelPlan(plan.id);
        saveBlob(
          new Blob([JSON.stringify(exported, null, 2)], {
            type: "application/json",
          }),
          `${fileName(plan.name)}.json`,
        );
        setReport(null);
      } catch (error) {
        setReport({
          detail: errorText(error),
          retry: { label: "Try again", run: () => void exportJson(plan) },
          title: `${plan.name} could not be exported`,
          tone: "bad",
        });
      }
    }

    return {
      clearReport: () => setReport(null),
      clearResults,
      exportJson,
      remove,
      report,
      rotateKeys,
      sendAgain: (plan: TunnelPlanRecord) =>
        switchTunnels([plan], plan.enabled, true),
      setReport,
      turnOff: (plans: TunnelPlanRecord[]) =>
        switchTunnels(plans.filter((plan) => plan.enabled), false, false),
      turnOn: (plans: TunnelPlanRecord[]) =>
        switchTunnels(plans.filter((plan) => !plan.enabled), true, false),
    };
  }, [byId, confirm, dashboard, name, onDeleted, report]);
}

export type TunnelActions = ReturnType<typeof useTunnelActions>;

function TunnelNames({ plans }: { plans: TunnelPlanRecord[] }) {
  if (plans.length < 2) return null;
  return (
    <ul className="netNames">
      {plans.map((plan) => (
        <li key={plan.id}>{plan.name}</li>
      ))}
    </ul>
  );
}

function revisionTarget(plan: TunnelPlanRecord): TunnelPlanRevisionTarget {
  return { expected_revision: plan.revision, plan_id: plan.id };
}

/** Which servers did not get their job, and why. Null when all did. */
export function undeliveredText(
  sync: readonly RuntimeConfigDispatchRecord[],
  name: (clientId: string) => string,
): string | null {
  const missed = sync.filter((outcome) => outcome.status !== "queued");
  if (missed.length === 0) return null;
  return missed
    .map(
      (outcome) =>
        `${name(outcome.client_id)}: ${outcome.error?.trim() || "the control plane gave no reason"}.`,
    )
    .join(" ")
    .replace(/\.\./g, ".");
}

function refusal(code: string | undefined): string {
  switch (code) {
    case "tunnel_plan_snapshot_stale":
      return "someone changed it in the meantime, look at it and try again";
    case "tunnel_plan_not_found":
      return "it no longer exists";
    case "tunnel_plan_endpoint_agent_not_found":
      return "one of its servers was deleted";
    default:
      return code
        ? code.replace(/^tunnel_plan_/, "").replace(/_/g, " ")
        : "the control plane refused it";
  }
}

function fileName(value: string): string {
  return (
    value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "tunnel"
  );
}
