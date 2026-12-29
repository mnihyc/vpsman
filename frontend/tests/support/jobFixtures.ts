import type {
  JobHistoryRecord,
  JobOperation,
  JobRolloutRecord,
  JobTargetRecord,
} from "../../src/types";

/**
 * A believable history for the job pages: what runs now, what went wrong and
 * what schedules did. Times are relative, so "3 min ago" stays true.
 */

const ME = "99999999-aaaa-4bbb-8ccc-000000000001";
const SOMEBODY = "99999999-aaaa-4bbb-8ccc-000000000002";
const SCHEDULE = "51515151-6161-4717-8abc-defdefdefdef";

type Output = {
  client_id: string;
  created_at: string;
  data_base64: string;
  done: boolean;
  exit_code: number | null;
  job_id: string;
  seq: number;
  stream: string;
};

type Story = {
  actor?: string | null;
  /** Seconds ago. */
  age: number;
  operation: JobOperation;
  schedule?: string | null;
  servers: string[];
  status: JobHistoryRecord["status"];
  /** Seconds it took. Null: still going. */
  took: number | null;
  type: string;
};

export type JobStories = {
  jobOutputsOverride: Record<string, Output[]>;
  jobRequestsOverride: Record<string, { operation: unknown }>;
  jobRolloutsOverride: JobRolloutRecord[];
  jobTargetsOverride: Record<string, JobTargetRecord[]>;
  jobsOverride: JobHistoryRecord[];
};

/** The job ids of the stories, in the order in which they are listed. */
export const JOB_IDS = {
  running: "a1000000-0000-4000-8000-000000000001",
  staged: "a1000000-0000-4000-8000-000000000002",
  reload: "a1000000-0000-4000-8000-000000000003",
  mixed: "a1000000-0000-4000-8000-000000000004",
  failed: "a1000000-0000-4000-8000-000000000005",
  scheduled: "a1000000-0000-4000-8000-000000000006",
  read: "a1000000-0000-4000-8000-000000000007",
  stopped: "a1000000-0000-4000-8000-000000000008",
  /** Open on the second server, where it holds back the next one. */
  terminal: "a1000000-0000-4000-8000-000000000009",
  held: "a1000000-0000-4000-8000-000000000010",
} as const;

const PROCESSES = {
  processes: Array.from({ length: 50 }, (_, index) => ({
    command: [
      "/sbin/init",
      "nginx: worker process",
      "/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock",
      "sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups",
    ][index % 4],
    name: ["systemd", "nginx", "dockerd", "sshd"][index % 4],
    pid: 1 + index * 17,
    ppid: index === 0 ? 0 : 1,
    rss_kib: (index % 7) * 17_920 + 4_096,
    state: "S",
    uid: index % 4 === 1 ? 33 : 0,
  })),
  source: "linux_procfs",
  truncated: true,
  type: "process_list",
};

const shell = (...argv: string[]): JobOperation => ({
  argv,
  pty: false,
  type: "shell",
});

const script = (text: string): JobOperation => ({
  script: text,
  type: "shell_script",
});

const text = (value: string) => Buffer.from(value).toString("base64");

export function jobStories(servers: readonly string[]): JobStories {
  const some = (count: number) => servers.slice(0, count);
  const now = Date.now();
  const at = (secondsAgo: number) =>
    new Date(now - secondsAgo * 1000).toISOString();
  const stories: Record<string, Story> = {
    [JOB_IDS.running]: {
      age: 38,
      operation: script(
        "#!/bin/sh\nset -eu\napt-get update -qq\napt-get -y --with-new-pkgs upgrade\n",
      ),
      servers: [...servers],
      status: "running",
      took: null,
      type: "shell_script",
    },
    [JOB_IDS.staged]: {
      age: 420,
      operation: shell("systemctl", "restart", "nginx"),
      servers: some(Math.min(12, servers.length)),
      status: "running",
      took: null,
      type: "shell_argv",
    },
    [JOB_IDS.reload]: {
      age: 1_260,
      operation: shell("systemctl", "reload", "nginx"),
      servers: some(Math.min(9, servers.length)),
      status: "completed",
      took: 4,
      type: "shell_argv",
    },
    [JOB_IDS.mixed]: {
      age: 3_900,
      operation: script("df -h / | tail -1\nfree -m | sed -n 2p\n"),
      servers: [...servers],
      status: "partial_success",
      took: 3_660,
      type: "shell_script",
    },
    [JOB_IDS.failed]: {
      age: 9_400,
      operation: shell("docker", "compose", "-f", "/srv/app/compose.yml", "up", "-d"),
      servers: some(1),
      status: "failed",
      took: 12,
      type: "shell_argv",
    },
    [JOB_IDS.scheduled]: {
      actor: null,
      age: 14_400,
      operation: shell("uptime"),
      schedule: SCHEDULE,
      servers: some(2),
      status: "completed",
      took: 2,
      type: "scheduled_shell_argv",
    },
    [JOB_IDS.read]: {
      actor: SOMEBODY,
      age: 90_000,
      operation: { limit: 50, type: "process_list" },
      servers: some(1),
      status: "completed",
      took: 1,
      type: "process_list",
    },
    [JOB_IDS.stopped]: {
      age: 260_000,
      operation: shell("rsync", "-a", "/srv/data/", "/mnt/archive/data/"),
      servers: some(Math.min(3, servers.length)),
      status: "canceled",
      took: 640,
      type: "shell_argv",
    },
    [JOB_IDS.terminal]: {
      age: 720,
      operation: { type: "terminal_open" } as JobOperation,
      servers: servers.slice(1, 2),
      status: "running",
      took: null,
      type: "terminal_open",
    },
    [JOB_IDS.held]: {
      actor: null,
      age: 95,
      operation: { type: "runtime_config_sync" } as JobOperation,
      servers: servers.slice(1, 2),
      status: "queued",
      took: null,
      type: "runtime_config_sync",
    },
  };
  const jobs = Object.entries(stories).map(([id, story]): JobHistoryRecord => ({
    actor_id: story.actor === undefined ? ME : story.actor,
    command_type: story.type,
    completed_at: story.took === null ? null : at(story.age - story.took),
    created_at: at(story.age),
    id,
    max_timeout_secs: 3600,
    payload_hash: id.replace(/-/g, "").padEnd(64, "0"),
    privileged: true,
    source_schedule_id: story.schedule ?? null,
    status: story.status,
    target_count: story.servers.length,
  }));
  const targets = Object.fromEntries(
    Object.entries(stories).map(([id, story]) => [
      id,
      story.servers.map((server, index) =>
        targetOf(id, story, server, index, at),
      ),
    ]),
  );
  const outputs = Object.fromEntries(
    Object.entries(stories).map(([id, story]) => [
      id,
      story.servers.flatMap((server, index) =>
        outputsOf(id, targets[id][index], server, index, at(story.age)),
      ),
    ]),
  );
  return {
    jobOutputsOverride: outputs,
    jobRequestsOverride: Object.fromEntries(
      Object.entries(stories).map(([id, { operation }]) => [id, { operation }]),
    ),
    jobRolloutsOverride: [stagesOf(stories[JOB_IDS.staged], at)],
    jobTargetsOverride: targets,
    jobsOverride: jobs,
  };
}

function targetOf(
  jobId: string,
  story: Story,
  server: string,
  index: number,
  at: (secondsAgo: number) => string,
): JobTargetRecord {
  const result = (
    status: JobTargetRecord["status"],
    exitCode: number | null,
    message: string | null = null,
    took = 1 + (index % 4),
  ): JobTargetRecord => {
    const waits = status === "queued";
    const active = waits || status === "dispatching" || status === "running";
    return {
      client_id: server,
      completed_at: active ? null : at(Math.max(0, story.age - took)),
      deadline_at: at(story.age - 3_720),
      display_name: null,
      exit_code: exitCode,
      job_id: jobId,
      message,
      started_at: waits ? null : at(story.age),
      status,
    };
  };
  switch (jobId) {
    case JOB_IDS.running:
      if (index % 31 === 3) return result("failed", 100, null, 12);
      if (index % 29 === 7) return result("dispatching", null);
      return index % 3 === 0 ? result("running", null) : result("completed", 0);
    case JOB_IDS.staged:
      return index === 0 ? result("completed", 0) : result("queued", null);
    case JOB_IDS.mixed:
      if (index % 40 === 5) return result("failed", 127);
      if (index % 90 === 12) return result("agent_timeout", null, "command_timeout");
      if (index % 97 === 17) {
        return result("control_timeout", null, "control_deadline_elapsed");
      }
      if (index % 97 === 40) {
        return result("skipped", null, "target_suspended: target is suspended");
      }
      return result("completed", 0);
    case JOB_IDS.failed:
      return result("failed", 1, null, 12);
    case JOB_IDS.terminal:
      return result("running", null);
    case JOB_IDS.held:
      return result("queued", null);
    case JOB_IDS.stopped:
      return index === 0
        ? result("completed", 0, null, 600)
        : result("canceled", null, "operator_stopped_job", 640);
    default:
      return result("completed", 0);
  }
}

function outputsOf(
  jobId: string,
  target: JobTargetRecord,
  server: string,
  index: number,
  createdAt: string,
): Output[] {
  if (target.exit_code === null) return [];
  const chunk = (stream: string, value: string, seq: number): Output => ({
    client_id: server,
    created_at: createdAt,
    data_base64: text(value),
    done: true,
    exit_code: target.exit_code,
    job_id: jobId,
    seq,
    stream,
  });
  switch (jobId) {
    case JOB_IDS.failed:
      return [
        chunk("stdout", " Network app_default  Creating\n Network app_default  Created\n Container app-web-1  Creating\n", 0),
        chunk("stderr", "Error response from daemon: Conflict. The container name \"/app-web-1\" is already in use by container \"9f1c22ab8e07\". You have to remove (or rename) that container to be able to reuse that name.\n", 1),
      ];
    case JOB_IDS.mixed:
      return target.exit_code === 0
        ? [chunk("stdout", `/dev/vda1        78G   ${20 + (index % 5)}G   55G  27% /\nMem:            7946        1204        3012          84        3729        6431\n`, 0)]
        : [chunk("stderr", "sh: 2: free: not found\n", 0)];
    case JOB_IDS.running:
      return target.exit_code === 0
        ? [chunk("stdout", "0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n", 0)]
        : [chunk("stderr", "E: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 1814 (unattended-upgr)\n", 0)];
    case JOB_IDS.read:
      return [
        chunk("stdout", JSON.stringify(PROCESSES), 0),
        chunk(
          "status",
          JSON.stringify({
            count: PROCESSES.processes.length,
            source: "linux_procfs",
            truncated: true,
            type: "process_list",
          }),
          1,
        ),
      ];
    case JOB_IDS.scheduled:
      return [chunk("stdout", " 14:02:11 up 41 days,  3:12,  0 users,  load average: 0.08, 0.03, 0.01\n", 0)];
    default:
      return [];
  }
}

function stagesOf(
  story: Story,
  at: (secondsAgo: number) => string,
): JobRolloutRecord {
  const batchSize = 5;
  return {
    batch_delay_secs: 30,
    batch_size: batchSize,
    canary_client_ids: [story.servers[0]],
    completed_at: null,
    created_at: at(story.age),
    current_batch: 1,
    failure_baseline: 0,
    job_id: JOB_IDS.staged,
    review_hash: "staged-pause",
    max_failures: 0,
    next_batch_at: at(story.age - 60),
    pause_after_canary: true,
    pause_reason: "canary_review",
    status: "paused",
    targets: story.servers.map((server, index) => ({
      batch_index: index === 0 ? 0 : 1 + Math.floor((index - 1) / batchSize),
      client_id: server,
      message: index === 0 ? "completed" : null,
      status: index === 0 ? "completed" : "queued",
    })),
    total_batches: 1 + Math.ceil((story.servers.length - 1) / batchSize),
    updated_at: at(story.age - 60),
  };
}

/** Servers v-101, v-102, … Two are offline, one is suspended, one is new. */
export function fleetOf(count: number) {
  const cities = ["ams", "fra", "lhr", "iad", "sfo", "sin"];
  const status = (index: number) =>
    index === 7 || index === 8
      ? "offline"
      : index === 9
        ? "suspended"
        : index === 10
          ? "never"
          : "online";
  return Array.from({ length: count }, (_, index) => ({
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      effective_uid: 0,
      privilege_mode: "root",
      unprivileged_hint: null,
    },
    display_name: `${cities[index % cities.length]}-edge-${String(index + 1).padStart(2, "0")}`,
    id: `v-${101 + index}`,
    last_ip: `10.20.0.${index + 1}`,
    process_incarnation_id: index === 10 ? null : `boot-${index}`,
    registration_ip: `198.51.100.${index + 1}`,
    status: status(index),
    suspension:
      index === 9
        ? { reason: null, suspended_at: "2026-06-01T00:00:00Z" }
        : null,
    tags: ["payments", `provider:${index % 2 ? "acme" : "other"}`],
  }));
}
