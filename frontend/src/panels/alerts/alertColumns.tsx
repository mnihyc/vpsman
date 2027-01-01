import {
  alertCategoryLabel,
  alertEnd,
  alertRecordKindLabel,
  alertSeverityLabel,
  alertSeverityTone,
  alertState,
  presentFleetAlert,
} from "../../alertPresentation";
import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import { ServerLink } from "../../console/navigation";
import { durationText } from "../../jobLabels";
import type { FleetAlertRecord } from "../../types";
import { Status, Time } from "../../ui/display";
import { formatMoment } from "../../utils";
import { alertNote } from "./alertActions";
import { lastedSeconds, severityRank } from "./alertList";
import { alertRule, alertSummary } from "./alertSummary";
import { Nothing } from "./Nothing";

type Column = ConsoleDataGridColumn<FleetAlertRecord>;

/** What is wrong. The search also finds the rule, the kind and the raw text. */
export const alertColumn: Column = {
  cell: (alert) => {
    const { note, title } = alertSummary(alert);
    return (
      <>
        {title}
        {/* There is no room for the column of details there. */}
        {note && <small className="alertPhoneNote">{note}</small>}
      </>
    );
  },
  header: "Alert",
  id: "alert",
  searchValue: (alert) => {
    const summary = alertSummary(alert);
    const rule = alertRule(alert);
    return [
      summary.title,
      alert.title,
      alert.detail,
      alertCategoryLabel(alert.category),
      alert.category,
      alertRecordKindLabel(alert.record_kind),
      alert.status,
      rule?.ruleName,
      rule?.checkName,
    ]
      .filter(Boolean)
      .join(" ");
  },
  sortValue: (alert) => alertSummary(alert).title,
  width: "fit",
};

export const severityColumn: Column = {
  cell: (alert) => (
    <Status tone={alertSeverityTone(alert.severity)}>
      {alertSeverityLabel(alert.severity)}
    </Status>
  ),
  header: "Severity",
  id: "severity",
  mobileState: true,
  searchValue: (alert) => alertSeverityLabel(alert.severity),
  sortValue: (alert) => severityRank(alert.severity),
  width: "fit",
};

export function serverColumn(serverName: (id: string) => string): Column {
  return {
    cell: (alert) =>
      alert.client_id ? (
        <ServerLink id={alert.client_id} />
      ) : (
        <Nothing />
      ),
    header: "Server",
    id: "server",
    searchValue: (alert) =>
      alert.client_id
        ? `${serverName(alert.client_id)} ${alert.client_id}`
        : alert.target_id,
    sortValue: (alert) => (alert.client_id ? serverName(alert.client_id) : ""),
    width: "fit",
  };
}

export const noteColumn: Column = {
  cell: (alert) => alertSummary(alert).note,
  header: "Details",
  hideBelow: 900,
  id: "details",
  minSize: 140,
  searchValue: (alert) => alertSummary(alert).note,
  size: 240,
  width: "grow",
};

export const ruleColumn: Column = {
  cell: (alert) => alertRule(alert)?.ruleName ?? <Nothing />,
  header: "Rule",
  hideBelow: 1150,
  id: "rule",
  searchValue: (alert) => alertRule(alert)?.ruleName,
  width: "fit",
};

export const categoryColumn: Column = {
  cell: (alert) => alertCategoryLabel(alert.category),
  header: "Kind",
  hideBelow: 1320,
  id: "category",
  searchValue: (alert) => alertCategoryLabel(alert.category),
  width: "fit",
};

export const startedColumn: Column = {
  cell: (alert) =>
    presentFleetAlert(alert).malformed ? (
      <Nothing />
    ) : (
      <Time value={alert.lifecycle.triggered_at} />
    ),
  header: "Started",
  hideBelow: 736,
  id: "started",
  mobileValue: true,
  sortValue: (alert) => alert.lifecycle?.triggered_at ?? "",
  tooltip: () => null,
  width: "fit",
};

/** Who is on it. Nothing to say about an alert nobody has touched. */
export function stateColumn(
  action: (alert: FleetAlertRecord) => React.ReactNode,
): Column {
  return {
    cell: (alert) => {
      const { key, label, tone } = alertState(alert);
      if (key === "attention") return action(alert);
      return (
        <Status detail={alertNote(alert)} tone={tone}>
          {label}
          {key === "muted" &&
            alert.muted_until_unix &&
            ` until ${mutedUntil(alert.muted_until_unix)}`}
        </Status>
      );
    },
    header: "State",
    id: "state",
    searchValue: (alert) =>
      [
        alertState(alert).label,
        alert.operator_state,
        alert.lifecycle?.state,
        alert.state_reason,
      ]
        .filter(Boolean)
        .join(" "),
    sortValue: (alert) => alertState(alert).label,
    tooltip: () => null,
    width: "fit",
  };
}

export function mutedUntil(unix: number): string {
  return formatMoment(new Date(unix * 1000).toISOString());
}

/* History ------------------------------------------------------------------------ */

/** Beside how long it lasted, this is only worth its room on wide screens. */
export const endedColumn: Column = {
  cell: (alert) => {
    const facts = presentFleetAlert(alert);
    return facts.malformed || facts.current ? (
      <Nothing />
    ) : (
      <Time value={alert.lifecycle.resolved_at} />
    );
  },
  header: "Ended",
  hideBelow: 1450,
  id: "ended",
  sortValue: (alert) => alert.lifecycle?.resolved_at ?? "9999",
  tooltip: () => null,
  width: "fit",
};

export const howColumn: Column = {
  cell: (alert) => {
    const end = alertEnd(alert);
    if (!end) {
      return presentFleetAlert(alert).current ? (
        <Status tone={alertSeverityTone(alert.severity)}>Still open</Status>
      ) : (
        <Nothing />
      );
    }
    return (
      <>
        <Status tone={end.kind === "recovered" ? "ok" : "off"}>
          {end.label}
        </Status>
        {alert.lifecycle.resolution_note && (
          <span className="muted"> {alert.lifecycle.resolution_note}</span>
        )}
      </>
    );
  },
  header: "How it ended",
  id: "how",
  minSize: 120,
  searchValue: (alert) =>
    [
      alertEnd(alert)?.label,
      alert.lifecycle?.resolution_reason,
      alert.lifecycle?.resolution_note,
    ]
      .filter(Boolean)
      .join(" "),
  size: 220,
  width: "grow",
};

export const lastedColumn: Column = {
  align: "end",
  cell: (alert) => {
    const seconds = lastedSeconds(alert);
    return seconds === null ? (
      <Nothing />
    ) : (
      durationText(seconds)
    );
  },
  header: "Lasted",
  id: "lasted",
  sortValue: (alert) => lastedSeconds(alert) ?? Number.MAX_SAFE_INTEGER,
  width: "fit",
};
