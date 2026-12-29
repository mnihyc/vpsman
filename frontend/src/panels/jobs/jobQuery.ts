import { quoteSelectorValue, tokenizeSearchExpression } from "../../searchExpression";

/** Ready-made filters of the job list, in the job search language. */

export type JobView =
  | "all"
  | "approvals"
  | "artifacts"
  | "failed"
  | "mine"
  | "running"
  | "scheduled"
  | "staged";

const VIEWS: readonly JobView[] = [
  "all",
  "approvals",
  "artifacts",
  "failed",
  "mine",
  "running",
  "scheduled",
  "staged",
];

export function jobViewOf(tab: string | null): JobView {
  return VIEWS.find((view) => view === tab) ?? "all";
}

/** What a view asks for. Approvals are not jobs yet, so they ask nothing. */
export function viewCondition(
  view: JobView,
  { me, staged }: { me: string | null; staged: readonly string[] },
): string | null {
  switch (view) {
    case "failed":
      return "status in [failed, partial_success, agent_timeout, control_timeout, rejected]";
    case "mine":
      return me ? `actor_id = ${me}` : null;
    case "running":
      return "status in [queued, running]";
    case "scheduled":
      return "source = schedule";
    case "staged":
      return jobIdCondition(staged);
    case "all":
    case "artifacts":
    case "approvals":
      return null;
  }
}

/** The order of the IDs does not matter, so it must not look like a new search. */
export function jobIdCondition(jobIds: readonly string[]): string {
  return `id in [${[...jobIds].sort().join(", ")}]`;
}

export function serverCondition(clientId: string): string {
  return `target = ${quoteSelectorValue(clientId)}`;
}

/* Background steps ------------------------------------------------------------- */

/**
 * Steps the console and the control plane take on the way to something else,
 * such as every folder somebody opens. They would fill whole pages between the
 * jobs people started.
 */
const STEPS = [
  "file_list_dir",
  "file_stat",
  "file_transfer_chunk",
  "file_transfer_commit",
  "file_transfer_download_chunk",
  "network_routing_status",
  "network_status",
];

/**
 * Settings on their way to a server and what a tool reads when it opens. Worth
 * a line only when it fails.
 */
const ROUTINE = [
  "runtime_config_sync",
  "scheduled_runtime_config_sync",
  "service_inventory",
  "storage_inventory",
];

const UNREMARKABLE = ["queued", "running", "completed"];

export function withoutBackgroundSteps(): string {
  return `type not in [${STEPS.join(", ")}] && !(type in [${ROUTINE.join(", ")}] && status in [${UNREMARKABLE.join(", ")}])`;
}

/** The same rule for jobs that are already loaded, as on Home. */
export function isBackgroundStep(job: {
  command_type: string;
  status: string;
}): boolean {
  return (
    STEPS.includes(job.command_type) ||
    (ROUTINE.includes(job.command_type) && UNREMARKABLE.includes(job.status))
  );
}

/**
 * A search for one of the hidden kinds, or for a job by its ID, has to find it
 * although background steps are hidden.
 */
export function asksForBackground(typed: string): boolean {
  const { tokens } = tokenizeSearchExpression(typed);
  return tokens.some(({ kind, value }, index) => {
    if (kind !== "term" && kind !== "string") return false;
    const next = tokens[index + 1]?.kind;
    const isField =
      next === "operator" ||
      next === "in" ||
      (next === "not" && tokens[index + 2]?.kind === "in");
    if (isField) return false;
    const word = value
      .slice(value.indexOf(":") + 1)
      .toLowerCase()
      .replace(/[*?]/g, "")
      .replace(/[\s-]+/g, "_");
    if (/^[0-9a-f]{8}(_|$)/.test(word)) return true;
    return (
      word.length > 2 &&
      [...STEPS, ...ROUTINE].some((type) => type.includes(word))
    );
  });
}

/* Putting it together ------------------------------------------------------------ */

/**
 * Joins what the person typed with the conditions of the page. A comment runs
 * to the end of its line, so the closing bracket goes on a line of its own.
 */
export function composeJobQuery(
  typed: string,
  conditions: ReadonlyArray<string | null>,
): string {
  const parts = conditions.filter((condition): condition is string =>
    Boolean(condition),
  );
  if (typed.trim()) {
    if (parts.length === 0) return typed;
    parts.unshift(`${typed}\n`);
  }
  return parts.length === 1
    ? parts[0]
    : parts.map((part) => `(${part})`).join(" && ");
}
