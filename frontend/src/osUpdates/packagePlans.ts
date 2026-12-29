import { automaticJobTimeout, jobTimeoutProblem } from "../jobMaxTimeout";
import type { FrozenJob } from "../frozenJob";
import { targetIsFinal, targetReason } from "../jobLabels";
import { rolloutPolicy, selectorNote, type Stages } from "../runRequest";
import { reachText, serverCount } from "../runTargets";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  AgentView,
  HostPackageProvider,
  HostPackageUpdateApplyResult,
  HostPackageUpdatePlanRecord,
} from "../types";
import type { Tone } from "../ui/display";

/**
 * Package updates of one server: the last list its package manager reported,
 * what that means, and the two jobs that check and install.
 */
export type ServerUpdates = {
  plan: HostPackageUpdatePlanRecord;
  server: AgentView;
};

/** One row per server; a server that was never checked has an empty plan. */
export function serverUpdates(
  servers: readonly AgentView[],
  plans: readonly HostPackageUpdatePlanRecord[],
): ServerUpdates[] {
  const byServer = new Map(plans.map((plan) => [plan.client_id, plan]));
  return servers.map((server) => ({
    plan: currentPlan(byServer.get(server.id) ?? neverChecked(server.id)),
    server,
  }));
}

/** An install consumes a plan. Never count the old candidates as ready
 * after a completed or partly failed installation. */
function currentPlan(
  plan: HostPackageUpdatePlanRecord,
): HostPackageUpdatePlanRecord {
  const install = plan.install_since_check;
  if (!install) return plan;
  return {
    ...plan,
    packages: [],
    plan_hash: null,
    truncated: false,
    reboot_required_before: install.reboot_required_after,
  };
}

function neverChecked(clientId: string): HostPackageUpdatePlanRecord {
  return {
    capability: null,
    client_id: clientId,
    evidence_error: null,
    last_attempt: null,
    metadata_refresh_requested: false,
    metadata_refreshed: false,
    observed_at: null,
    packages: [],
    plan_hash: null,
    reboot_required_before: null,
    source_job_id: null,
    truncated: false,
  };
}

/* What the list means --------------------------------------------------------- */

export type UpdatesState = {
  code:
    | "check_failed"
    | "checking"
    | "current"
    | "install_failed"
    | "installed"
    | "installing"
    | "too_many"
    | "unchecked"
    | "unreadable"
    | "unsupported"
    | "updates";
  detail: string | null;
  label: string;
  /** Null for the ordinary answers, which need no color. */
  tone: Tone | null;
};

const UNSUPPORTED: Record<string, string> = {
  ambiguous: "More than one package manager",
  probe_failed: "Could not detect",
  unsupported: "Not supported",
};

/** What is happening on the server right now, or went wrong in this session. */
type UpdatesActivity = {
  installFailure?: string | null;
  installing?: boolean;
};

export function updatesState(
  plan: HostPackageUpdatePlanRecord,
  { installFailure = null, installing = false }: UpdatesActivity = {},
): UpdatesState {
  const installed = plan.install_since_check;
  if (installing || (installed && !targetIsFinal(installed.status))) {
    return quick("installing", "Installing", "info");
  }
  if (plan.last_attempt && !targetIsFinal(plan.last_attempt.status)) {
    return quick("checking", "Checking", "info");
  }
  if (installFailure) {
    return {
      code: "install_failed",
      detail: installFailure,
      label: "Install failed",
      tone: "bad",
    };
  }
  if (installed) {
    if (installed.status === "completed")
      return quick("installed", "Installed", "ok");
    return {
      code: "install_failed",
      tone: "bad",
      label: "Install failed",
      detail:
        targetReason({ exit_code: null, ...installed }) ??
        "Check again before retrying.",
    };
  }
  if (plan.evidence_error) {
    return {
      code: "unreadable",
      detail: "The stored result cannot be read. Check for updates again.",
      label: "Cannot be read",
      tone: "bad",
    };
  }
  if (plan.last_attempt && plan.last_attempt.status !== "completed") {
    const reason = targetReason({ exit_code: null, ...plan.last_attempt });
    return {
      code: "check_failed",
      detail: `${reason ?? "The server gave no reason"}.${plan.observed_at ? " The list is from an earlier check." : ""}`,
      label: "Last check failed",
      tone: "warn",
    };
  }
  if (!plan.observed_at) return quick("unchecked", "Not checked");
  if (plan.capability?.status !== "supported") {
    return {
      code: "unsupported",
      detail:
        plan.capability?.reason ??
        "The agent found no package manager it can work with.",
      label: UNSUPPORTED[plan.capability?.status ?? "unsupported"],
      tone: null,
    };
  }
  if (plan.truncated) {
    return {
      code: "too_many",
      detail:
        "There are more updates than can be reviewed here. Install some of them on the server first.",
      label: "Too many to list",
      tone: "warn",
    };
  }
  return plan.packages.length === 0
    ? quick("current", "Up to date")
    : quick("updates", updateCount(plan.packages.length));
}

function quick(
  code: UpdatesState["code"],
  label: string,
  tone: Tone | null = null,
): UpdatesState {
  return { code, detail: null, label, tone };
}

export function updateCount(count: number): string {
  return `${count} ${count === 1 ? "update" : "updates"}`;
}

export function updatesNeedAttention({ code }: UpdatesState): boolean {
  return (
    code === "check_failed" ||
    code === "install_failed" ||
    code === "too_many" ||
    code === "unreadable"
  );
}

/**
 * One line about all of them. A server that was never checked is named as
 * such: it must not read like one without updates.
 */
export function updatesSummary(
  plans: readonly HostPackageUpdatePlanRecord[],
): string | null {
  if (plans.length === 0) return null;
  const all = serverCount(plans.length);
  const count = (matches: (plan: HostPackageUpdatePlanRecord) => boolean) =>
    plans.filter(matches).length;
  const waiting = count((plan) => plan.packages.length > 0 || plan.truncated);
  const current = count(
    (plan) =>
      !plan.install_since_check &&
      plan.observed_at !== null &&
      plan.evidence_error === null &&
      plan.capability?.status === "supported" &&
      plan.packages.length === 0 &&
      !plan.truncated,
  );
  const unchecked = count(
    (plan) => !plan.install_since_check && plan.observed_at === null,
  );
  const installed = count(
    (plan) => plan.install_since_check?.status === "completed",
  );
  const restart = count((plan) => plan.reboot_required_before === true);
  const first =
    waiting > 0
      ? `${waiting} of ${all} ${waiting === 1 ? "has" : "have"} updates`
      : current === plans.length
        ? `${current === 1 ? "1 server is" : `All ${all} are`} up to date`
        : current > 0
          ? `${current} of ${all} ${current === 1 ? "is" : "are"} up to date`
          : all;
  return [
    first,
    unchecked > 0 &&
      (unchecked < plans.length
        ? `${unchecked} not checked`
        : `${unchecked === 1 ? "not" : "none"} checked yet`),
    installed > 0 && `updates installed on ${installed}`,
    restart > 0 && `${restart} ${restart === 1 ? "needs" : "need"} a restart`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Order of the list: most updates first, then what is not known for sure. */
export function updatesRank(
  plan: HostPackageUpdatePlanRecord,
  { code }: UpdatesState,
): number {
  if (code === "too_many") return Number.MAX_SAFE_INTEGER;
  const unsure = ["current", "unsupported", "unchecked"].indexOf(code);
  return Math.max(plan.packages.length, unsure < 0 ? 0.3 : unsure / 10);
}

/** Servers where installing is possible right now, most updates first. */
export function serversToUpdate(
  rows: readonly ServerUpdates[],
): ServerUpdates[] {
  return rows
    .filter((row) => installBlocked(row) === null)
    .sort(
      (left, right) =>
        right.plan.packages.length - left.plan.packages.length ||
        left.server.display_name.localeCompare(right.server.display_name),
    );
}

/* What is possible -------------------------------------------------------------- */

/** "Offline", "Suspended", or null when the server answers right now. */
export function checkBlocked({ server }: ServerUpdates): string | null {
  return reachText(server);
}

/**
 * Whether the server is known to be able to fetch new package lists. One that
 * was never checked has not said so yet, and pacman can only do it together
 * with a full upgrade; both report what they already know.
 */
export function canFetchLists({ plan }: ServerUpdates): boolean {
  return (
    plan.capability?.status === "supported" &&
    plan.capability.can_refresh_metadata
  );
}

export function installBlocked(row: ServerUpdates): string | null {
  const unreachable = checkBlocked(row);
  if (unreachable) return unreachable;
  const { plan } = row;
  if (plan.install_since_check) {
    return targetIsFinal(plan.install_since_check.status)
      ? "Check again to get the current package list"
      : "An installation is underway";
  }
  if (plan.last_attempt && !targetIsFinal(plan.last_attempt.status))
    return "Checking the package list";
  if (plan.evidence_error || !plan.observed_at) {
    return "Check for updates first";
  }
  if (plan.capability?.status !== "supported" || !plan.capability.can_apply) {
    return plan.capability?.reason ?? "The agent there cannot install updates";
  }
  if (plan.truncated) return "There are more updates than can be reviewed here";
  if (plan.packages.length === 0) return "There is nothing to install";
  if (!plan.plan_hash || !plan.capability.provider)
    return "Check for updates first";
  return null;
}

/* Jobs ------------------------------------------------------------------------------ */

const REFRESH_SECS = 900;
const CHECK_SECS = 180;
const INSTALL_SECS = 3600;

/** No agent runs a job longer than its own limit. */
function boundedBy(servers: readonly AgentView[], wanted: number): number {
  return servers.reduce(
    (limit, { capabilities }) =>
      Math.max(1, Math.min(limit, capabilities.max_job_timeout_secs || limit)),
    wanted,
  );
}

function selector(servers: readonly AgentView[]): string {
  return selectorNote(
    selectorExpressionForClientIds(servers.map((server) => server.id)),
    servers,
  );
}

/**
 * Asks servers for their list of updates. With `refresh` they fetch new
 * package lists first, which changes files on the server and needs a signature.
 */
function freezeCheck(
  rows: readonly ServerUpdates[],
  refresh: boolean,
): FrozenJob {
  const servers = rows.map((row) => row.server);
  return {
    argv: [],
    command: "package_update_plan",
    confirmed: false,
    destructive: false,
    force_unprivileged: false,
    job_id: crypto.randomUUID(),
    max_timeout_secs: automaticJobTimeout(
      boundedBy(servers, refresh ? REFRESH_SECS : CHECK_SECS),
    ),
    operation: {
      type: "package_update_plan",
      // Several servers can have different package managers.
      expected_provider:
        rows.length === 1 ? (rows[0].plan.capability?.provider ?? null) : null,
      refresh_metadata: refresh,
    },
    privileged: refresh,
    selector_expression: selector(servers),
    target_client_ids: servers.map((server) => server.id),
  };
}

/** The jobs of one check: with new package lists wherever that is possible. */
export function freezeChecks(
  rows: readonly ServerUpdates[],
  fetchLists: boolean,
): FrozenJob[] {
  const reachable = rows.filter((row) => checkBlocked(row) === null);
  const fetching = fetchLists ? reachable.filter(canFetchLists) : [];
  const asking = reachable.filter((row) => !fetching.includes(row));
  return [
    ...(fetching.length > 0 ? [freezeCheck(fetching, true)] : []),
    ...(asking.length > 0 ? [freezeCheck(asking, false)] : []),
  ];
}

export function installLimit(rows: readonly ServerUpdates[]): number {
  return automaticJobTimeout(
    boundedBy(
      rows.map((row) => row.server),
      INSTALL_SECS,
    ),
  );
}

export function installLimitProblem(
  rows: readonly ServerUpdates[],
  limit: number | null,
): string | null {
  const problem = jobTimeoutProblem(limit);
  if (limit === null || problem) return problem;
  const max = boundedBy(
    rows.map((row) => row.server),
    limit,
  );
  return limit > max
    ? `The selected agents allow at most ${max} seconds per server`
    : null;
}

/** One reviewed command, even when every server has a different package
 * manager or candidate list. Keep the existing single-server operation. */
export function freezeInstalls(
  rows: readonly ServerUpdates[],
  seconds: number | null = null,
  stages: Stages | null = null,
): FrozenJob {
  if (!rows.length) throw new Error("Choose a server with updates");
  const limitError = installLimitProblem(rows, seconds);
  if (limitError) throw new Error(limitError);
  const plans = rows.map(({ plan, server }) => {
    const blocked = installBlocked({ plan, server });
    if (blocked) throw new Error(blocked);
    const provider = plan.capability?.provider;
    if (plan.client_id !== server.id || !provider || !plan.plan_hash)
      throw new Error("Check for updates first");
    return { client_id: server.id, provider, plan_hash: plan.plan_hash };
  });
  const servers = rows.map((row) => row.server);
  const one = plans.length === 1 ? plans[0] : null;
  return {
    argv: [],
    command: one ? "package_update_apply" : "package_update_batch",
    confirmed: true,
    destructive: true,
    force_unprivileged: false,
    job_id: crypto.randomUUID(),
    max_timeout_secs: seconds ?? installLimit(rows),
    operation: one
      ? {
          type: "package_update_apply",
          provider: one.provider,
          plan_hash: one.plan_hash,
        }
      : { type: "package_update_batch", plans },
    privileged: true,
    selector_expression: selector(servers),
    target_client_ids: servers.map((server) => server.id),
    rollout: rolloutPolicy(stages, servers),
  };
}

export function readInstallResult(text: string): HostPackageUpdateApplyResult {
  let parsed: HostPackageUpdateApplyResult;
  try {
    parsed = JSON.parse(text) as HostPackageUpdateApplyResult;
  } catch {
    throw new Error(
      "The server's report about the installation cannot be read",
    );
  }
  if (
    parsed.type !== "package_update_apply" ||
    typeof parsed.accepted_plan_hash !== "string" ||
    !Array.isArray(parsed.remaining_packages)
  ) {
    throw new Error("The server's report about the installation is incomplete");
  }
  return parsed;
}

/* Words ------------------------------------------------------------------------------- */

const PROVIDERS: Record<HostPackageProvider, string> = {
  apt: "APT",
  dnf: "DNF",
  pacman: "Pacman",
  yum: "YUM",
};

const DISTRIBUTIONS: Record<string, string> = {
  almalinux: "AlmaLinux",
  arch: "Arch Linux",
  centos: "CentOS",
  debian: "Debian",
  fedora: "Fedora",
  ol: "Oracle Linux",
  rhel: "RHEL",
  rocky: "Rocky Linux",
  ubuntu: "Ubuntu",
};

export function providerLabel(
  provider: HostPackageProvider | null | undefined,
): string | null {
  return provider ? PROVIDERS[provider] : null;
}

/** "Debian 12", or null when the server has not said. */
export function systemLabel(plan: HostPackageUpdatePlanRecord): string | null {
  const id = plan.capability?.distro_id.trim();
  if (!id) return null;
  const name = DISTRIBUTIONS[id.toLowerCase()] ?? id;
  return plan.capability?.distro_version
    ? `${name} ${plan.capability.distro_version}`
    : name;
}
