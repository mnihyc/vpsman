import { expect, test } from "@playwright/test";
import {
  JOB_COMMAND_TYPES,
  JOB_STATUSES,
  JOB_TARGET_STATUSES,
} from "../src/generated/protocolContracts";
import { structuredResult } from "../src/jobData";
import {
  countOutcomes,
  durationText,
  jobIsFinal,
  jobStatusLook,
  jobTypeLabel,
  outcomeText,
  outcomeTone,
  targetDetail,
  targetReason,
  targetStatusLook,
} from "../src/jobLabels";
import { cleanTerminalText, errorLine, outputStreams } from "../src/jobOutput";
import {
  allFinal,
  comparedOutputs,
  firstToLookAt,
  groupResults,
  mayExplain,
  waitingForServer,
} from "../src/jobResults";
import {
  jobStages,
  newFailures,
  stagePosition,
  queuedInCurrentStage,
  stageText,
} from "../src/jobStages";
import {
  commandLine,
  exactRequest,
  operationTitle,
  storedOperation,
  titleNeedsRequest,
} from "../src/operationText";
import { parseCommandArgv } from "../src/privilege";
import type {
  JobOutputRecord,
  JobRolloutRecord,
  JobTargetRecord,
} from "../src/types";

function target(
  client_id: string,
  status: JobTargetRecord["status"],
  message: string | null = null,
  exit_code: number | null = null,
): JobTargetRecord {
  return {
    client_id,
    completed_at: null,
    display_name: client_id,
    exit_code,
    job_id: "job",
    message,
    started_at: null,
    status,
  };
}

function output(
  seq: number,
  stream: string,
  bytes: string | Uint8Array,
  extra: Partial<JobOutputRecord> = {},
): JobOutputRecord {
  return {
    client_id: "v-1",
    created_at: "2026-06-01T00:00:00Z",
    data_base64: Buffer.from(bytes).toString("base64"),
    done: false,
    exit_code: null,
    job_id: "job",
    seq,
    storage: "inline",
    stream,
    ...extra,
  };
}

test("every job type, status and server status has its own words", () => {
  for (const type of JOB_COMMAND_TYPES) {
    expect(jobTypeLabel(type), type).not.toContain("_");
    expect(jobTypeLabel(`scheduled_${type}`)).toBe(jobTypeLabel(type));
  }
  for (const status of JOB_STATUSES) {
    expect(jobStatusLook(status).label, status).not.toContain("_");
  }
  for (const status of JOB_TARGET_STATUSES) {
    expect(targetStatusLook(status).label, status).not.toContain("_");
  }
  expect(jobIsFinal("running")).toBe(false);
  expect(jobIsFinal("partial_success")).toBe(true);
  expect(jobStatusLook("something_new")).toEqual({
    label: "Something new",
    tone: "off",
  });
});

test("reasons are sentences, whatever form the code arrives in", () => {
  expect(
    targetReason(target("a", "skipped", "target_suspended: target is suspended; job skipped")),
  ).toBe("This server is suspended, so nothing was sent");
  expect(
    targetReason(target("a", "agent_timeout", "stopped by limit (command_timeout)")),
  ).toBe("Stopped at the time limit");
  expect(targetReason(target("a", "failed", null, 17))).toBe("Exit code 17");
  expect(targetReason(target("a", "failed", "disk_full: No space left"))).toBe(
    "No space left",
  );
  expect(
    targetReason(
      target("a", "failed", "tunnel_reachability: ping_exit:Some(1)", 1),
    ),
  ).toBe("No reply");
  expect(targetReason(target("a", "completed", "accepted", 0))).toBeNull();
  expect(targetReason(target("a", "running", "still working"))).toBeNull();
});

test("an agent receipt distinguishes a download, an unchanged installation and a verified restart", () => {
  const completed = (message: string) =>
    target("edge", "completed", message, 0);
  expect(targetDetail(completed("agent_update_check: current"))).toBe(
    "Already up to date",
  );
  expect(targetDetail(completed("agent_update: staged"))).toBe(
    "Downloaded, ready to switch",
  );
  expect(
    targetDetail(
      completed("agent_update_activation: activated_pending_restart"),
    ),
  ).toContain("restart not verified");
  expect(
    targetDetail(
      completed("agent update activation heartbeat verified after restart"),
    ),
  ).toContain("Restarted with the verified build");
  expect(
    targetDetail(
      target("edge", "failed", "agent_update_check: downgrade_blocked", 2),
    ),
  ).toContain("older");
  const check = { type: "agent_update_check" as const };
  expect(operationTitle(check)).toBe("Update and restart agent");
  expect(operationTitle({ ...check, activate: false })).toBe(
    "Download agent update",
  );
  expect(operationTitle({ ...check, restart_agent: false })).toContain(
    "without restarting",
  );
  const lines = [
    { type: "agent_update_check", status: "staging" },
    { type: "agent_update", status: "staged" },
    { type: "agent_update_activation", status: "activated_pending_restart" },
    { type: "agent_update_activation_heartbeat", status: "completed" },
  ];
  const [result] = outputStreams(
    lines.map((line, i) => output(i, "status", JSON.stringify(line))),
  );
  expect(JSON.parse(result.text)).toEqual(lines);
});

test("a job that starts on an offline server is waiting, not starting", () => {
  expect(targetStatusLook("dispatching", { offline: true }).label).toBe(
    "Waiting for server",
  );
  expect(targetStatusLook("dispatching").label).toBe("Starting");
  expect(targetStatusLook("running", { offline: true }).label).toBe("Running");
});

test("counts read as a sentence and color only what needs a look", () => {
  const counts = countOutcomes(
    ["completed", "completed", "failed", "dispatching"],
    5,
  );
  expect(counts).toMatchObject({
    active: 2,
    failed: 1,
    succeeded: 2,
    total: 5,
    waiting: 1,
  });
  expect(outcomeText(counts)).toBe("1 failed, 2 succeeded, 1 running, 1 waiting");
  expect(outcomeText(counts, 1)).toBe(
    "1 failed, 2 succeeded, 1 waiting, 1 waiting for an offline server",
  );
  expect(outcomeTone(counts)).toBe("info");
  expect(outcomeTone(countOutcomes(["completed", "failed"]))).toBe("warn");
  expect(outcomeTone(countOutcomes(["failed"]))).toBe("bad");
  expect(outcomeTone(countOutcomes(["skipped"]))).toBe("off");
  expect([0, 45, 250, 3_600, 90_061].map(durationText)).toEqual([
    "0 s", "45 s", "4 min 10 s", "1 h", "1 d 1 h",
  ]);
});

test("servers with the same end are one group, problems first", () => {
  const targets = [
    target("a", "completed"),
    target("b", "failed", null, 1),
    target("c", "completed"),
    target("d", "failed", null, 1),
    target("e", "failed", null, 2),
    target("f", "dispatching"),
  ];
  const offline = (id: string) => id === "f";
  const errors = new Map<string, string>();
  expect(
    groupResults(targets, offline, { errors }).map(({ clientIds, look, reason }) => [
      look.label,
      reason,
      clientIds.join(""),
    ]),
  ).toEqual([
    ["Failed", "Exit code 1", "bd"],
    ["Failed", "Exit code 2", "e"],
    ["Waiting for server", null, "f"],
    ["Succeeded", null, "ac"],
  ]);
  expect(firstToLookAt(groupResults(targets, offline, { errors }))).toBe("b");
  // Without a problem, a server that is done says more than one that waits.
  expect(
    firstToLookAt(
      groupResults([target("x", "queued"), target("y", "completed")], offline, {
        errors,
      }),
    ),
  ).toBe("y");
  expect(firstToLookAt([])).toBeNull();
  expect(waitingForServer(targets, offline)).toHaveLength(1);
  expect(allFinal(targets, 6)).toBe(false);
  expect(allFinal(targets.slice(0, 5), 5)).toBe(true);
  expect(allFinal(targets.slice(0, 5), 6)).toBe(false);
});

test("servers with the same error keep their distinct output groups", () => {
  const targets = [
    target("a", "failed", null, 1),
    target("b", "failed", null, 1),
    target("c", "failed", null, 1),
    target("d", "completed"),
    target("e", "running"),
  ];
  expect(mayExplain(targets)).toEqual(["a", "b", "c"]);
  const group = (
    client_ids: string[],
    preview: string,
    output_compare_basis = "binary",
  ) => ({
    byte_count: 1,
    client_ids,
    exit_code: null,
    group_id: client_ids.join(""),
    output_compare_basis,
    output_digest_hex: client_ids.join(""),
    preview,
    representative_client_id: client_ids[0],
    status: "completed" as const,
    stream_count: 1,
    target_count: client_ids.length,
  });
  const comparison = (
    groups: Array<ReturnType<typeof group>>,
    fromCommand = true,
  ) =>
    comparedOutputs(
      {
        compared_at: "",
        compared_targets: 5,
        group_count: groups.length,
        groups,
        job_id: "job",
        mode: "binary",
        rows: [],
        total_targets: 5,
      },
      { fromCommand },
    );
  const read = groupResults(targets, () => false, {
    compared: comparison([
      group(["a"], "first try at 10:00"),
      group(["b"], "first try at 10:01"),
      group(["c"], "first try at 10:02"),
      group(["d"], "done"),
    ]),
    errors: new Map([
      ["a", "No space left"],
      ["b", "No space left"],
    ]),
  });
  expect(
    read.map(({ clientIds, preview }) => [clientIds.join(""), preview]),
  ).toEqual([
    ["a", "No space left"],
    ["b", "No space left"],
    ["c", "first try at 10:02"],
    ["e", null],
    ["d", "done"],
  ]);
  // Large output is compared by its hash; the API's remark is not output.
  expect(
    comparison([
      group(["d"], "Artifact-backed retained output; 3 chunks", "binary_metadata"),
    ]).get("d"),
  ).toMatchObject({ preview: null });
  // JSON says something when a command wrote it. As a report of the agent it
  // stays apart from other reports, but its line is not worth reading.
  const json = [group(["d"], '{"type":"agent_update_check","current":true}')];
  expect(comparison(json).get("d")).toMatchObject({
    preview: '{"type":"agent_update_check","current":true}',
  });
  expect(comparison(json, false).get("d")).toEqual({
    digest: "d",
    preview: null,
  });
});

test("the line that names the problem says why a command failed", () => {
  const cause = (text: string) => errorLine([output(1, "stderr", text)]);
  expect(cause("sh: 2: free: not found\n")).toBe("sh: 2: free: not found");
  expect(
    cause("  % Total    % Received\r  0     0\ncurl: (7) Failed to connect\n"),
  ).toBe("curl: (7) Failed to connect");
  expect(
    cause(
      "Traceback (most recent call last):\n  File x\nModuleNotFoundError: No module named 'x'\n",
    ),
  ).toBe("ModuleNotFoundError: No module named 'x'");
  // Hints after the problem do not hide it.
  expect(
    cause('Job for nginx.service failed.\nSee "systemctl status" for details.\n'),
  ).toBe("Job for nginx.service failed.");
  expect(cause("usage: x [-a]\n")).toBe("usage: x [-a]");
  expect(cause(`failed ${"a".repeat(300)}`)).toHaveLength(201);
  // What was written to the normal output is not an error.
  expect(errorLine([output(1, "stdout", "error: 0")])).toBeNull();
});

test("output chunks are joined before they are read as text", () => {
  const euro = Buffer.from("€\n");
  const [stdout] = outputStreams([
    output(2, "stdout", euro.subarray(1)),
    output(1, "stdout", Buffer.concat([Buffer.from("cost 5 "), euro.subarray(0, 1)])),
  ]);
  expect(stdout).toMatchObject({ id: "stdout", note: null, text: "cost 5 €\n" });
});

test("output says when it is cut, stored apart, removed or not text", () => {
  const status = JSON.stringify({
    output_limit_bytes: 65_536,
    stderr_truncated: false,
    stdout_truncated: true,
    type: "shell_argv",
  });
  const cut = outputStreams([
    output(1, "stdout", "a"),
    output(2, "stderr", "b"),
    output(3, "status", status, { done: true }),
  ]);
  // How a command was started is no news; that it was cut is said on top.
  expect(cut.map(({ id }) => id)).toEqual(["stdout", "stderr"]);
  expect(cut[0].note).toContain("the first 64 KiB");
  expect(cut[1].note).toBeNull();
  const [apart] = outputStreams([
    output(1, "stdout", "", { artifact_size_bytes: 900_000, storage: "object_store" }),
  ]);
  expect(apart).toMatchObject({ bytes: 900_000, complete: true, text: "" });
  expect(apart.note).toContain("too large");
  const [removed] = outputStreams([
    output(1, "stdout", "", { storage: "artifact_deleted" }),
  ]);
  expect(removed).toMatchObject({ complete: false });
  expect(removed.note).toContain("removed");
  const [binary] = outputStreams([output(1, "stdout", Uint8Array.of(0, 1, 2))]);
  expect(binary).toMatchObject({ text: "" });
  expect(binary.note).toContain("not text");
  expect(outputStreams([output(1, "stdout", "")])).toEqual([]);
});

test("terminal control sequences do not reach the page", () => {
  expect(cleanTerminalText("\u001b[1;31mred\u001b[0m\r\nnext\u0007")).toBe("red\nnext");
  expect(cleanTerminalText("10%\r20%\r30%\ndone")).toBe("30%\ndone");
  expect(cleanTerminalText("\u001b]0;title\u0007prompt$ ls\t-l")).toBe("prompt$ ls\t-l");
});

test("a title names the job without pretending to be the request", () => {
  expect(
    operationTitle({ argv: ["/bin/echo", "it's fine", "$HOME"], pty: false, type: "shell" }),
  ).toBe(`/bin/echo 'it'\\''s fine' '$HOME'`);
  expect(
    operationTitle({ script: "#!/bin/sh\nset -eu\n\napt-get update\n", type: "shell_script" }),
  ).toBe("apt-get update");
  expect(operationTitle({ name: "edge", type: "process_restart" })).toBe(
    "Restart process edge",
  );
  expect(
    operationTitle({
      follow_symlinks: false,
      include_config: true,
      missing_path_policy: "skip",
      paths: ["/etc", "/srv", "/opt"],
      type: "backup",
    }),
  ).toBe("Backup /etc, /srv and 2 more");
  expect(titleNeedsRequest("shell_script")).toBe(true);
  expect(titleNeedsRequest("file_push")).toBe(false);
});

test("a command line parses back into the same arguments", () => {
  const argv = ["/usr/bin/printf", "", "a b", "it's", "$HOME", "x=1", "tab\there"];
  expect(parseCommandArgv(commandLine(argv))).toEqual(argv);
});

test("the exact request keeps every argument apart and leaves files out", () => {
  expect(exactRequest({ argv: ["a b", "c"], pty: false, type: "shell" })).toMatchObject({
    label: "Arguments",
    text: `["a b","c"]`,
  });
  expect(exactRequest({ script: " x\n", type: "shell_script" }).text).toBe(" x\n");
  const push = exactRequest({
    data_base64: "A".repeat(4_000),
    path: "/tmp/a",
    type: "file_push",
  });
  expect(push.label).toContain("without the file");
  expect(push.text).toContain("4,000 characters");
  expect(push.text).not.toContain("AAAA");
  expect(storedOperation(null)).toBeNull();
  expect(storedOperation(["x"])).toBeNull();
});

test("a structured result reads as facts and tables, with units", () => {
  const result = structuredResult(
    JSON.stringify({
      type: "process_list",
      truncated: false,
      source: "linux_procfs",
      missing: null,
      limit_bytes: 65_536,
      waited_ms: 12.3456,
      sha256_hex: "ab".repeat(32),
      processes: [
        { command: "/sbin/init", pid: 1, rss_kib: 1 },
        { command: "my_worker", pid: 812, rss_kib: null, tags: ["a", "b"] },
      ],
      nested: { deep: { deeper: { deepest: 1 } } },
    }),
  );
  expect(result?.all).toEqual([
    {
      facts: [
        { label: "Truncated", value: { kind: "text", value: "No" } },
        { label: "Source", value: { kind: "text", value: "Linux procfs" } },
        { label: "Limit", value: { kind: "bytes", value: 65_536 } },
        { label: "Waited", value: { kind: "text", value: "12.35 ms" } },
        { label: "SHA-256", value: { kind: "code", value: "ab".repeat(32) } },
      ],
      kind: "facts",
      title: null,
    },
    {
      columns: ["Command", "PID", "Memory", "Tags"],
      kind: "table",
      rows: [
        [
          { kind: "code", value: "/sbin/init" },
          { kind: "number", value: 1 },
          { kind: "bytes", value: 1024 },
          null,
        ],
        [
          { kind: "text", value: "my_worker" },
          { kind: "number", value: 812 },
          null,
          { kind: "text", value: "a, b" },
        ],
      ],
      title: "Processes",
    },
    {
      facts: [
        { label: "Deeper", value: { kind: "code", value: '{"deepest":1}' } },
      ],
      kind: "facts",
      title: "Deep",
    },
  ]);
  // A speed test, as a server sends it.
  const speedTest = structuredResult(
    JSON.stringify({
      bytes: 4_194_304,
      direction: "right_to_left",
      elapsed_ms: 3000,
      packet_loss_ratio: 0.0025,
      probe: "tcp_throughput",
      rate_limit_kbps: 100_000,
      throughput_mbps: 11.184,
    }),
  );
  expect(speedTest?.all).toEqual([
    {
      facts: [
        { label: "Bytes", value: { kind: "bytes", value: 4_194_304 } },
        { label: "Direction", value: { kind: "text", value: "Right to left" } },
        { label: "Elapsed", value: { kind: "seconds", value: 3 } },
        { label: "Packet loss", value: { kind: "text", value: "0.25%" } },
        { label: "Probe", value: { kind: "text", value: "TCP throughput" } },
        { label: "Rate limit", value: { kind: "text", value: "100 Mbps" } },
        { label: "Throughput", value: { kind: "text", value: "11.18 Mbps" } },
      ],
      kind: "facts",
      title: null,
    },
  ]);
  expect(structuredResult("load average: 0.1")).toBeNull();
  expect(structuredResult("{not json")).toBeNull();
  expect(structuredResult('{"type":"backup"}')).toBeNull();
});

test("stages count failures since the last look, skipped servers included", () => {
  const rollout: JobRolloutRecord = {
    batch_delay_secs: 0,
    batch_size: 2,
    canary_client_ids: ["a"],
    completed_at: null,
    created_at: "2026-06-01T00:00:00Z",
    current_batch: 1,
    failure_baseline: 1,
    job_id: "job",
    review_hash: "review",
    max_failures: 0,
    next_batch_at: "2026-06-01T00:00:00Z",
    pause_after_canary: true,
    pause_reason: "failure_threshold",
    status: "paused",
    targets: [
      { batch_index: 0, client_id: "a", message: null, status: "failed" },
      { batch_index: 1, client_id: "b", message: null, status: "completed" },
      { batch_index: 1, client_id: "c", message: null, status: "skipped" },
      { batch_index: 2, client_id: "d", message: null, status: "queued" },
    ],
    total_batches: 3,
    updated_at: "2026-06-01T00:00:00Z",
  };
  expect(
    jobStages(rollout).map(({ done, failed, label, state }) => [
      label,
      state,
      done,
      failed,
    ]),
  ).toEqual([
    ["First server", "done", 1, 1],
    ["Stage 1", "current", 2, 1],
    ["Stage 2", "next", 0, 0],
  ]);
  // One of the two was accepted when somebody continued before.
  expect(newFailures(rollout)).toBe(1);
  expect(stageText(rollout)).toBe(
    "Paused after 1 failure. Check them, then continue or stop.",
  );
  // Completed and skipped targets are never released a second time.
  expect(queuedInCurrentStage(rollout)).toBe(0);
  expect(queuedInCurrentStage({ ...rollout, current_batch: 2 })).toBe(1);
  const lateSkip = { ...rollout, targets: [
    ...rollout.targets,
    { batch_index: 2, client_id: "e", message: null, status: "skipped" as const },
  ]};
  expect(newFailures(lateSkip)).toBe(1);
  expect(stagePosition(rollout)).toBe("stage 1 of 2");
  expect(stagePosition({ ...rollout, current_batch: 0 })).toBe("first server");
});
