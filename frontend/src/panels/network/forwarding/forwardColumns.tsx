import { useMemo } from "react";
import type { ConsoleDataGridColumn } from "../../../components/ConsoleDataGrid";
import { ServerLink, useServers } from "../../../console/navigation";
import {
  destinationText,
  familyLabel,
  FORWARD_MODES,
  incomingText,
} from "../../../portForwardStatus";
import { Status, Time, TwoLines } from "../../../ui/display";
import { Missing } from "../TunnelParts";
import { useSettingNames } from "../useSettingNames";
import {
  connectionCount,
  forwardLines,
  lookedUpNames,
  repliesText,
  shortReplies,
} from "./describeForward";
import type { ForwardRow } from "./useForwardRows";

/** Off until somebody wants them: they repeat a second line. */
export const HIDDEN_FORWARD_COLUMNS = {
  domain: false,
  mode: false,
};

export function useForwardColumns(): ConsoleDataGridColumn<ForwardRow>[] {
  const { name } = useServers();
  const names = useSettingNames();
  return useMemo(() => {
    return [
      {
        cell: ({ rule }) => (
          <TwoLines below={FORWARD_MODES[rule.mode].label} whole>
            {rule.name}
          </TwoLines>
        ),
        header: "Rule",
        id: "rule",
        minSize: 120,
        mobilePrimary: true,
        searchValue: ({ rule }) => rule.name,
        size: 180,
        sortValue: ({ rule }) => rule.name,
        tooltip: ({ rule }) => rule.name,
        width: "grow",
      },
      {
        cell: ({ rule }) => <ServerLink id={rule.client_id} />,
        header: "Server",
        id: "server",
        minSize: 130,
        searchValue: ({ rule }) => `${name(rule.client_id)} ${rule.client_id}`,
        size: 190,
        sortValue: ({ rule }) => name(rule.client_id),
        width: "fit",
      },
      {
        cell: ({ rule }) => (
          <TwoLines
            below={
              rule.mode !== "custom_adapter" && familyLabel(rule.address_family)
            }
          >
            {incomingText(rule)}
          </TwoLines>
        ),
        header: "Comes in",
        id: "incoming",
        minSize: 110,
        searchValue: ({ rule }) => incomingText(rule),
        size: 180,
        sortValue: ({ rule }) =>
          (rule.pool?.incoming[0] ?? rule.mappings[0]?.incoming)?.start ?? 0,
        width: "fit",
      },
      {
        cell: ({ rule }) => (
          <TwoLines
            below={
              lookedUpNames(rule).length > 0 &&
              (rule.pool
                ? `from ${lookedUpNames(rule).join(", ")}`
                : `now ${rule.target_ip}`)
            }
            whole
          >
            {destinationText(rule)}
          </TwoLines>
        ),
        header: "Goes to",
        hideBelow: 763,
        id: "target",
        minSize: 110,
        mobileValue: true,
        // Every address of a list can be found, not just what fits the cell.
        searchValue: ({ rule }) =>
          `${destinationText(rule)} ${forwardLines({ ...rule, pool: rule.pool ?? null }, names)
            .filter((line) => ["domain", "script", "target"].includes(line.id))
            .map((line) => line.value)
            .join(" ")}`,
        size: 260,
        sortValue: ({ rule }) => destinationText(rule),
        tooltip: ({ rule }) =>
          forwardLines({ ...rule, pool: rule.pool ?? null }, names)
            .filter((line) => ["domain", "script", "target"].includes(line.id))
            .map((line) => line.value)
            .join("\n"),
        width: "grow",
      },
      {
        cell: ({ status }) =>
          status.group === "active" ? (
            <Status detail={status.detail} tone={status.tone}>
              {status.label}
            </Status>
          ) : (
            <TwoLines
              below={
                status.detail && (
                  <span className="netReason">{status.detail}</span>
                )
              }
              whole
            >
              <Status pulse={status.busy} tone={status.tone}>
                {status.label}
              </Status>
            </TwoLines>
          ),
        header: "Status",
        id: "status",
        minSize: 110,
        mobileState: true,
        searchValue: ({ status }) =>
          `${status.label} ${status.detail ?? ""}`,
        size: 340,
        sortValue: ({ status }) => status.label,
        tooltip: ({ status }) =>
          status.group === "active"
            ? null
            : [status.label, status.detail].filter(Boolean).join("\n"),
        width: "grow",
      },
      {
        cell: ({ rule }) => FORWARD_MODES[rule.mode].label,
        header: "Type",
        id: "mode",
        minSize: 120,
        searchValue: ({ rule }) =>
          `${FORWARD_MODES[rule.mode].label} ${FORWARD_MODES[rule.mode].hint}`,
        size: 160,
        width: "fit",
      },
      {
        cell: ({ rule }) =>
          lookedUpNames(rule).join(", ") || <Missing />,
        header: "Name",
        headerTitle: "The name the address was looked up from",
        id: "domain",
        minSize: 130,
        searchValue: ({ rule }) => lookedUpNames(rule).join(" "),
        size: 190,
        sortValue: ({ rule }) => lookedUpNames(rule).join(", "),
        width: "fit",
      },
      {
        cell: ({ rule }) => shortReplies(rule),
        header: "Replies",
        hideBelow: 1160,
        id: "replies",
        minSize: 120,
        searchValue: ({ rule }) => repliesText(rule),
        size: 170,
        tooltip: ({ rule }) => repliesText(rule),
        width: "fit",
      },
      {
        align: "end",
        cell: ({ rule }) => connectionCount(rule) ?? <Missing />,
        header: "Connections",
        headerTitle: "New connections since the server applied its rules last",
        hideBelow: 960,
        id: "matches",
        minSize: 100,
        size: 120,
        sortValue: ({ rule }) =>
          rule.runtime_observed_unix ? (rule.nat_matches ?? -1) : -1,
        width: "fit",
      },
      {
        align: "end",
        cell: ({ rule }) => <Time value={rule.updated_at} />,
        header: "Changed",
        hideBelow: 1340,
        id: "updated",
        minSize: 90,
        size: 110,
        sortValue: ({ rule }) => rule.updated_at,
        width: "fit",
      },
    ];
  }, [name, names]);
}
