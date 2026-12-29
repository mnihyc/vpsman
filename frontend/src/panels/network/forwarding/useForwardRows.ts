import { useMemo } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import {
  portForwardStatus,
  type PortForwardGroup,
  type PortForwardStatus,
} from "../../../portForwardStatus";
import type { PortForwardRuleRecord } from "../../../types";
import { useScopedServers } from "../../../console/useScopedServers";
import { isDamaged, type DamagedRule } from "./forwardDraft";

/** A rule with everything that is known about it right now. */
export type ForwardRow = {
  id: string;
  rule: PortForwardRuleRecord;
  status: PortForwardStatus;
};

const GROUP_ORDER: readonly PortForwardGroup[] = [
  "problem",
  "waiting",
  "removing",
  "active",
  "off",
];

/** Every rule, the ones that need a look first. */
export function useForwardRows() {
  const { portForwardError, portForwardLoadedAt, portForwardRules } =
    useConsole().dashboard;
  const { byId, name } = useServers();
  const servers = useScopedServers();
  const rows = useMemo(
    () =>
      portForwardRules
        .filter(
          (rule): rule is PortForwardRuleRecord => !isDamaged(rule),
        )
        .map(
          (rule): ForwardRow => ({
            id: rule.id,
            rule,
            status: portForwardStatus(
              rule,
              byId.get(rule.client_id)?.status === "online",
            ),
          }),
        )
        .sort(
          (left, right) =>
            GROUP_ORDER.indexOf(left.status.group) -
              GROUP_ORDER.indexOf(right.status.group) ||
            name(left.rule.client_id).localeCompare(
              name(right.rule.client_id),
            ) ||
            left.rule.name.localeCompare(right.rule.name),
        ),
    [byId, name, portForwardRules],
  );
  return {
    damaged: useMemo(
      () =>
        portForwardRules.filter(
          (rule): rule is DamagedRule =>
            isDamaged(rule) && (!servers || servers.has(rule.client_id)),
        ),
      [portForwardRules, servers],
    ),
    error: portForwardError,
    /** The rules on the servers chosen in the sidebar. */
    inScope: useMemo(
      () =>
        servers
          ? rows.filter(({ rule }) => servers.has(rule.client_id))
          : rows,
      [rows, servers],
    ),
    loaded: portForwardLoadedAt !== null,
    loadedAt: portForwardLoadedAt,
    rows,
  };
}
