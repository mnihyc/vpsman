import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../../webhookTemplate";
import type { NamedValue } from "./checkValues";
import type { WebhookTopic } from "./webhookFilter";

/** What a webhook sends as its text: everything, one line, or an own text. */
export type MessageKind = "own" | "short" | "standard";

export function messageKind(template: string): MessageKind {
  if (template === DEFAULT_WEBHOOK_BODY_TEMPLATE) return "standard";
  // Without a text the control plane writes one line of its own.
  return template.trim() ? "own" : "short";
}

const SERVERS = '{matched_vps.map(vps.display_name).join(", ")}';

/** A few lines to start an own text from, for what this webhook is about. */
export function ownTextStart(topic: WebhookTopic): string {
  switch (topic) {
    case "alerts":
      return `[if alert.triggered]{alert.severity}: {alert.title}
[else]Cleared: {alert.title}
[endif]{alert.detail}
Servers: ${SERVERS}`;
    case "jobs":
      return `Job {job.type}: {job.status}
Servers: ${SERVERS}`;
    case "schedules":
      return `Schedule {schedule.name}: {event.kind}
[if schedule.error]Error: {schedule.error}
[endif]Servers: ${SERVERS}`;
    case "servers":
      return `${SERVERS}: {event.to_status}`;
    case "timer":
    case "custom":
      return `{event.kind}
Servers: ${SERVERS}`;
  }
}

const GENERAL: readonly NamedValue[] = [
  { label: "Names of the servers", text: SERVERS },
  { label: "Number of servers", text: "{matched_vps.length}" },
  { label: "Kind of event", text: "{event.kind}" },
  { label: "Name of this webhook", text: "{rule.name}" },
];
const ALERT: readonly NamedValue[] = [
  { label: "Title of the alert", text: "{alert.title}" },
  { label: "Text of the alert", text: "{alert.detail}" },
  { label: "Severity", text: "{alert.severity}" },
  { label: "Kind of alert", text: "{alert.category}" },
  { label: "Rule name", text: "{policy.name}" },
  { label: "Check name", text: "{policy_rule.name}" },
  { label: "Started at", text: "{alert.triggered_at}" },
  { label: "Cleared at", text: "{alert.resolved_at}" },
  { label: "Why it cleared", text: "{alert.resolution_reason}" },
];
const JOB: readonly NamedValue[] = [
  { label: "Job type", text: "{job.type}" },
  { label: "Job result", text: "{job.status}" },
  { label: "Job ID", text: "{job.id}" },
  { label: "Number of servers in the job", text: "{job.target_count}" },
];
const SCHEDULE: readonly NamedValue[] = [
  { label: "Schedule name", text: "{schedule.name}" },
  // Not {schedule.last_job_error}: the control plane reads ".last" as a helper.
  { label: "Error", text: "{schedule.error}" },
];
const SERVER: readonly NamedValue[] = [
  { label: "New state", text: "{event.to_status}" },
  { label: "State before", text: "{event.from_status}" },
  { label: "Reason", text: "{event.reason}" },
];

/** The values that exist for this kind of event. */
export function textValues(topic: WebhookTopic): NamedValue[] {
  switch (topic) {
    case "alerts":
      return [...ALERT, ...GENERAL];
    case "jobs":
      return [...JOB, ...GENERAL];
    case "schedules":
      return [...SCHEDULE, ...JOB, ...GENERAL];
    case "servers":
      return [...SERVER, ...GENERAL];
    case "timer":
      return [...GENERAL];
    case "custom":
      return [...GENERAL, ...ALERT, ...JOB, ...SCHEDULE, ...SERVER];
  }
}
