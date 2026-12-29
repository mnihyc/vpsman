import {
  alertCategoryLabel,
  alertSeverityLabel,
} from "../../alertPresentation";
import { JOB_TERMINAL_STATUSES } from "../../generated/protocolContracts";
import { jobStatusLook } from "../../jobLabels";
import { parseServerChoice } from "../../serverChoice";
import { list } from "./checkWords";
import type {
  ScheduleEvent,
  ServerChange,
  TimerInterval,
  WebhookFilter,
} from "./webhookFilter";

export type WebhookNames = {
  check: (id: string) => string | null;
  rule: (id: string) => string | null;
  schedule: (id: string) => string | null;
  server: (id: string) => string;
};

/** More servers than this are counted instead of named. */
const NAMED_SERVERS = 3;

export const TIMER_LABELS: Record<TimerInterval, string> = {
  "1h": "Every hour",
  "1min": "Every minute",
  "30sec": "Every 30 s",
  "5min": "Every 5 min",
};
export const SCHEDULE_EVENT_LABELS: Record<ScheduleEvent, string> = {
  due: "starts",
  failed: "fails",
  job_finished: "ends",
};
export const SERVER_CHANGE_LABELS: Record<ServerChange, string> = {
  offline: "goes offline",
  online: "comes online",
};

/**
 * When a webhook sends, in one line. Null: it has its own expression, which is
 * shown as it is.
 */
export function webhookWords(
  filter: WebhookFilter,
  names: WebhookNames,
): string | null {
  switch (filter.topic) {
    case "custom":
      return null;
    case "alerts": {
      const edges = [filter.starts && "starts", filter.clears && "clears"].filter(
        (edge): edge is string => Boolean(edge),
      );
      const { rule } = filter;
      return joined([
        `Alert ${list(edges, "or")}`,
        list(filter.severities.map(alertSeverityLabel).map(lower), "or"),
        list(filter.categories.map(alertCategoryLabel), "or"),
        rule &&
          (rule.kind === "rule"
            ? `rule ${names.rule(rule.id) ?? "that no longer exists"}`
            : `check ${names.check(rule.id) ?? "that no longer exists"}`),
        serverWords(filter.servers, names.server),
      ]);
    }
    case "jobs":
      return joined([
        filter.results.length === 0 ||
        filter.results.length === JOB_TERMINAL_STATUSES.length
          ? "Job ends"
          : `Job ends: ${list(
              filter.results.map((result) => lower(jobStatusLook(result).label)),
              "or",
            )}`,
        scheduleWords(filter.schedule, names),
        serverWords(filter.servers, names.server),
      ]);
    case "servers":
      return joined([
        `Server ${list(filter.becomes.map((state) => SERVER_CHANGE_LABELS[state]), "or")}`,
        serverWords(filter.servers, names.server),
      ]);
    case "schedules":
      return joined([
        `Scheduled run ${list(filter.events.map((event) => SCHEDULE_EVENT_LABELS[event]), "or")}`,
        scheduleWords(filter.schedule, names),
        serverWords(filter.servers, names.server),
      ]);
    case "timer":
      return joined([TIMER_LABELS[filter.every], serverWords(filter.servers, names.server)]);
  }
}

function scheduleWords(id: string | null, names: WebhookNames): string {
  return id ? `schedule ${names.schedule(id) ?? "that no longer exists"}` : "";
}

/** The chosen servers in words. What the picker cannot show stays as written. */
export function serverWords(
  expression: string,
  name: (id: string) => string,
): string {
  const chosen = expression.trim();
  if (!chosen) return "";
  const choice = parseServerChoice(chosen);
  if (!choice) return `servers ${chosen}`;
  const { except, match, servers, tags } = choice;
  const taken = [
    choice.all && "any server",
    tags.length > 0 &&
      (match === "all"
        ? `servers with the tags ${list(tags, "and")}`
        : `servers with the tag ${list(tags, "or")}`),
    servers.length > 0 &&
      (servers.length > NAMED_SERVERS
        ? `${servers.length} chosen servers`
        : `server ${list(servers.map(name), "or")}`),
  ]
    .filter(Boolean)
    .join(" or ");
  return except.length > 0
    ? `${taken} without ${list(except.map(name), "and")}`
    : taken;
}

function joined(parts: Array<string | null | false>): string {
  return parts.filter(Boolean).join(", ");
}

function lower(text: string): string {
  return text.toLowerCase();
}
