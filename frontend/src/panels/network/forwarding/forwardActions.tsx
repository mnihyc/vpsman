import { useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import type {
  PortForwardBulkAction,
  PortForwardRuleRecord,
  PortForwardSyncRecord,
} from "../../../types";
import { toast } from "../../../ui/display";
import { plural } from "../networkText";
import type { ActionReport } from "../tunnelActions";
import { neverApplied, type DamagedRule } from "./forwardDraft";
import { forwardRefusal } from "./forwardErrors";

const VERBS: Record<PortForwardBulkAction, { done: string; label: string }> = {
  delete: { done: "deleted", label: "Delete" },
  disable: { done: "turned off", label: "Turn off" },
  enable: { done: "turned on", label: "Turn on" },
  reapply: { done: "sent again", label: "Send again" },
};

/** The rules an action really applies to. A rule being removed takes none. */
export function eligibleFor(
  action: PortForwardBulkAction,
  rules: readonly PortForwardRuleRecord[],
): PortForwardRuleRecord[] {
  return rules.filter(
    (rule) =>
      !rule.deleted_at &&
      (action === "enable"
        ? !rule.enabled
        : action === "disable"
          ? rule.enabled
          : true),
  );
}

/** Everything that changes a rule after it exists, except editing it. */
export function useForwardActions() {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const { byId, name } = useServers();
  const [report, setReport] = useState<ActionReport | null>(null);
  /** Rules that leave the list right away, because of what is done here. */
  const dropped = useRef(new Set<string>());

  return useMemo(() => {
    const isOffline = (id: string) =>
      byId.has(id) && byId.get(id)?.status !== "online";

    function offlineNote(rules: readonly PortForwardRuleRecord[]) {
      const offline = [...new Set(rules.map((rule) => rule.client_id))].filter(
        isOffline,
      );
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
    }

    function tell(
      what: string,
      done: string,
      sync: ReadonlyArray<{ client_id: string; sync: PortForwardSyncRecord }>,
      again: PortForwardRuleRecord[],
    ) {
      const missed = missedText(sync, name);
      if (!missed) {
        setReport(null);
        toast({ title: `${what} ${done}` });
        return;
      }
      setReport({
        detail: missed,
        retry:
          again.length > 0
            ? { label: "Send again", run: () => void run("reapply", again) }
            : undefined,
        title: `${what} ${done}, but ${sync.length === 1 ? "the server was not" : "not every server was"} told`,
        tone: "warn",
      });
    }

    async function run(
      action: PortForwardBulkAction,
      candidates: readonly PortForwardRuleRecord[],
    ) {
      const rules = eligibleFor(action, candidates);
      if (rules.length === 0) return;
      const single = rules.length === 1 ? rules[0] : null;
      const what = single ? single.name : plural(rules.length, "rule");
      const { done, label } = VERBS[action];
      await confirm({
        children: (
          <>
            {!(action === "delete" && rules.every(neverApplied)) &&
              offlineNote(rules)}
            {!single && <RuleNames name={name} rules={rules} />}
          </>
        ),
        confirmLabel: single
          ? action === "delete"
            ? "Delete rule"
            : label
          : `${label} ${plural(rules.length, "rule")}`,
        detail: consequence(action, rules, name),
        run: async () => {
          if (action === "delete") {
            for (const rule of rules.filter(neverApplied)) {
              dropped.current.add(rule.id);
            }
          }
          if (single) {
            const response = await refusable(() =>
              dashboard.mutatePortForwardRule(single.id, action, {
                confirmed: true,
                expected_revision: single.revision,
                reason: undefined,
              }),
            );
            tell(
              what,
              done,
              [{ client_id: single.client_id, sync: response.sync }],
              action === "delete" || "configuration_error" in response.rule
                ? []
                : [response.rule],
            );
            return;
          }
          const response = await refusable(() =>
            dashboard.bulkMutatePortForwardRules(
              action,
              rules.map((rule) => ({
                id: rule.id,
                expected_revision: rule.revision,
              })),
            ),
          );
          tell(
            what,
            done,
            response.sync,
            action === "delete" ? [] : response.rules,
          );
        },
        title: `${label} ${what}?`,
        tone: action === "enable" || action === "reapply" ? "normal" : "danger",
      });
    }

    /** Drops a rule although nobody knows whether the server cleaned up. */
    async function forget(rule: PortForwardRuleRecord, reason: string) {
      dropped.current.add(rule.id);
      const response = await refusable(() =>
        dashboard.mutatePortForwardRule(rule.id, "forget", {
          confirmed: true,
          expected_revision: rule.revision,
          reason,
        }),
      );
      tell(
        rule.name,
        "forgotten",
        [{ client_id: rule.client_id, sync: response.sync }],
        [],
      );
    }

    async function removeDamaged(rule: DamagedRule) {
      await confirm({
        confirmLabel: "Delete rule",
        detail: `This rule cannot be read: ${rule.configuration_error}. If the message names a script, correct that adapter instead and the rule comes back.`,
        run: async () => {
          const response = await refusable(() =>
            dashboard.mutatePortForwardRule(rule.id, "delete", {
              confirmed: true,
              expected_revision: rule.revision,
              reason: "retire_corrupt_persisted_configuration",
            }),
          );
          tell(
            rule.name,
            "deleted",
            [{ client_id: rule.client_id, sync: response.sync }],
            [],
          );
        },
        title: `Delete ${rule.name}?`,
        tone: "danger",
      });
    }

    return {
      clearReport: () => setReport(null),
      /** Its removal is reported here already. */
      dropped: (ruleId: string) => dropped.current.has(ruleId),
      forget,
      removeDamaged,
      report,
      run,
      setReport,
    };
  }, [byId, confirm, dashboard, name, report]);
}

export type ForwardActions = ReturnType<typeof useForwardActions>;

async function refusable<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    throw new Error(forwardRefusal(error).message);
  }
}

function RuleNames({
  name,
  rules,
}: {
  name: (clientId: string) => string;
  rules: readonly PortForwardRuleRecord[];
}) {
  return (
    <ul className="netNames">
      {rules.map((rule) => (
        <li key={rule.id}>
          {rule.name}
          <span className="netAside">{name(rule.client_id)}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the action does, in words. */
function consequence(
  action: PortForwardBulkAction,
  rules: readonly PortForwardRuleRecord[],
  name: (clientId: string) => string,
): string {
  const servers = new Set(rules.map((rule) => rule.client_id)).size;
  const where =
    servers === 1 ? name(rules[0].client_id) : plural(servers, "server");
  const many = rules.length > 1;
  switch (action) {
    case "enable":
      return `${where} ${servers === 1 ? "gets" : "get"} the ${many ? "rules" : "rule"} now. New connections to ${many ? "these ports follow them" : "this port follow it"}, even if Docker or the system forwards the port too.`;
    case "disable":
      return `${where} ${servers === 1 ? "stops" : "stop"} forwarding new connections, open ones may go on. The ${many ? "rules stay" : "rule stays"} saved here. If the clean-up on a server fails, look at its job before you turn ${many ? "them" : "it"} on again.`;
    case "reapply":
      return `${where} ${servers === 1 ? "gets all its" : "get all their"} forwarding rules once more. Your own scripts run again too.`;
    case "delete": {
      const drafts = rules.filter(neverApplied).length;
      const known = rules.length - drafts;
      const gone = many
        ? `${drafts === rules.length ? "These rules were" : `${plural(drafts, "rule")} ${drafts === 1 ? "was" : "were"}`} never turned on and go away at once. Nothing changes on a server.`
        : "It was never turned on, so it goes away at once. Nothing changes on the server.";
      const removed = many
        ? `${drafts === 0 ? "The rules stay" : `${plural(known, "rule")} ${known === 1 ? "stays" : "stay"}`} in the list as being removed until ${servers === 1 ? "the server confirms" : "the servers confirm"} it. Open connections may go on.`
        : `The rule stays in the list as being removed until ${where} confirms it. Open connections may go on.`;
      return [drafts > 0 && gone, known > 0 && removed].filter(Boolean).join(" ");
    }
  }
}

/** Which servers were not told, and why. Null when all were, or need not be. */
export function missedText(
  sync: ReadonlyArray<{ client_id: string; sync: PortForwardSyncRecord }>,
  name: (clientId: string) => string,
): string | null {
  const missed = sync.filter(({ sync: outcome }) =>
    ["not_queued", "queue_failed"].includes(outcome.status),
  );
  if (missed.length === 0) return null;
  return missed
    .map(
      ({ client_id, sync: outcome }) =>
        `${name(client_id)}: ${outcome.error?.trim() || "the control plane gave no reason"}.`,
    )
    .join(" ")
    .replace(/\.\./g, ".");
}
