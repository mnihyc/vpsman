import { expect, test } from "@playwright/test";
import {
  buildOperation,
  emptyRunForm,
  formWithOperation,
  RUN_JOB_TYPES,
  runFormProblems,
  usualTimeLimit,
  type RunForm,
} from "../src/panels/run/runForm";
import { shellSyntaxIn } from "../src/shellScript";
import { commandTypeOf } from "../src/runRequest";
import type { JobOperation } from "../src/types";

const NOW = new Date("2026-06-02T10:00:00Z");
const SHA = "Ab".repeat(32);

function form(part: Partial<RunForm>): RunForm {
  return { ...emptyRunForm(NOW), ...part };
}

/** One of every operation the Run page can show and change. */
const OPERATIONS: JobOperation[] = [
  { argv: ["/bin/echo", "a b", "$HOME"], pty: true, type: "shell" },
  { script: "set -eu\nuptime", type: "shell_script" },
  { follow_symlinks: true, path: "/etc/hosts", type: "file_pull" },
  {
    follow_symlinks: true,
    include_config: false,
    missing_path_policy: "skip",
    paths: ["/etc", "/srv/a b"],
    type: "backup",
  },
  { limit: 200, type: "process_list" },
  { type: "user_sessions" },
  {
    argv: ["/usr/bin/python3", "-m", "http.server"],
    cwd: "/srv",
    env: { MODE: "a=b", PORT: "8080" },
    limits: { memory_max_bytes: 1_048_576 },
    name: "web",
    policy: { restart: "always" },
    type: "process_start",
  },
  { name: "web", type: "process_stop" },
  { name: "web", type: "process_restart" },
  { name: null, type: "process_status" },
  { name: "web", type: "process_status" },
  { max_bytes: 4096, name: "web", type: "process_logs" },
  {
    artifact_url: "https://updates.example/vpsman-agent",
    sha256_hex: SHA.toLowerCase(),
    type: "agent_update",
  },
  {
    activate: true,
    restart_agent: false,
    type: "agent_update_check",
    version_url: "https://updates.example/version.json",
  },
  { activate: true, restart_agent: true, type: "agent_update_check" },
  { activate: false, restart_agent: false, type: "agent_update_check" },
  { staged_sha256_hex: SHA.toLowerCase(), type: "agent_update_activate" },
  {
    restart_agent: true,
    staged_sha256_hex: SHA.toLowerCase(),
    type: "agent_update_activate",
  },
  { type: "agent_update_rollback" },
  { rollback_sha256_hex: SHA.toLowerCase(), type: "agent_update_rollback" },
  {
    interfaces: ["eth0", "ens*"],
    start_unix: Date.parse("2026-05-01T00:00:00Z") / 1000,
    type: "network_traffic_import_vnstat",
  },
];

test("a stored operation opens in the form and comes out unchanged", () => {
  for (const operation of OPERATIONS) {
    const shown = formWithOperation(emptyRunForm(NOW), operation);
    expect(shown, operation.type).not.toBeNull();
    expect(runFormProblems(shown as RunForm, NOW.getTime()), operation.type).toEqual({});
    expect(buildOperation(shown as RunForm), operation.type).toEqual(operation);
  }
  const types = new Set<string>(OPERATIONS.map(commandTypeOf));
  // One of the two shell commands stands for both.
  expect([...RUN_JOB_TYPES].filter((type) => !types.has(type))).toEqual(["shell_argv"]);
  expect([...types].filter((type) => !RUN_JOB_TYPES.has(type))).toEqual([]);
});

test("operations with their own page do not open in the form", () => {
  for (const type of ["terminal_open", "file_transfer_start", "restore", "network_probe"]) {
    expect(formWithOperation(emptyRunForm(NOW), { type } as JobOperation)).toBeNull();
  }
});

test("an empty form starts with safe, visible defaults", () => {
  const empty = emptyRunForm(NOW);
  expect(empty.kind).toBe("command");
  expect(empty.vnstat).toEqual({ interfaces: "e*", since: "2026-06-01" });
  expect(empty.backup).toMatchObject({ agentSettings: true, paths: "/etc/hostname" });
  expect(usualTimeLimit("command")).toBe(3_600);
  expect(usualTimeLimit("agent-check")).toBe(300);
});

test("the manifest can use each server's address, an absolute file or local HTTP", () => {
  const problem = (manifestUrl: string) =>
    runFormProblems(
      form({
        kind: "agent-check",
        agentCheck: { activate: true, restart: true, manifestUrl },
      }),
    ).manifestUrl;
  for (const address of [
    "",
    "https://updates.example/version.json",
    "file:///opt/vpsman/version.json",
    "http://[::1]:9090/version.json",
  ])
    expect(problem(address)).toBeUndefined();
  for (const wrong of [
    "https://",
    "file://version.json",
    "http://localhost.example/version.json",
    "https://updates.example/#fragment",
    "https://example.com/" + "a".repeat(2048),
  ])
    expect(problem(wrong)).toBeTruthy();
});

test("values are normalized the way the agent expects them", () => {
  expect(
    buildOperation(form({ kind: "script", script: "\n  uptime \n" })),
  ).toEqual({ script: "\n  uptime \n", type: "shell_script" });
  expect(buildOperation(form({ kind: "processes", processLimit: 9_000 }))).toEqual({
    limit: 512,
    type: "process_list",
  });
  expect(
    buildOperation(
      form({
        agentCheck: { activate: false, manifestUrl: " ", restart: true },
        kind: "agent-check",
      }),
    ),
  ).toEqual({ activate: false, restart_agent: false, type: "agent_update_check" });
  expect(
    buildOperation(
      form({
        backup: { agentSettings: false, followLinks: false, paths: "/a, /b\n/a", skipMissing: false },
        kind: "backup",
      }),
    ),
  ).toMatchObject({ missing_path_policy: "fail", paths: ["/a", "/b"] });
});

test("problems name the field and say what to enter", () => {
  const problems = (part: Partial<RunForm>) =>
    runFormProblems(form(part), NOW.getTime());
  expect(problems({}).command).toBe("Enter a command");
  expect(problems({ command: { terminal: false, text: `echo "a` } }).command).toBe(
    "A quote is not closed",
  );
  expect(problems({ command: { terminal: false, text: "echo a\\" } }).command).toContain(
    "backslash",
  );
  expect(problems({ kind: "script" }).script).toBe("Enter a script");
  expect(problems({ kind: "script", script: "x".repeat(16_385) }).script).toContain("16 KiB");
  expect(problems({ kind: "script", script: "a\u0007b" }).script).toContain("control");
  expect(problems({ kind: "read-file" }).path).toContain("starting with /");
  const { backup, process } = emptyRunForm(NOW);
  expect(
    problems({ backup: { ...backup, paths: "/etc, home/me" }, kind: "backup" }).backupPaths,
  ).toContain(`"home/me"`);
  expect(
    problems({
      kind: "managed-process",
      process: { ...process, action: "start", command: "python3", environment: "PORT" },
    }),
  ).toEqual({
    environment: `"PORT" is not NAME=value`,
    processCommand: "Start with the full path of the program, such as /usr/bin/python3",
    processName: "Enter the name of the process",
  });
  expect(problems({ kind: "agent-install" })).toHaveProperty("url");
  expect(problems({ kind: "agent-install" })).toHaveProperty("sha256");
  expect(
    problems({ kind: "vnstat", vnstat: { interfaces: "e*h0", since: "2026-05-01" } }),
  ).toHaveProperty("interfaces");
  expect(
    problems({ kind: "vnstat", vnstat: { interfaces: "", since: "2026-07-01" } }),
  ).toEqual({ since: "The start must be in the past" });
  expect(() => buildOperation(form({}))).toThrow("Enter a command");
});

test("shell syntax is noticed only where a shell would act on it", () => {
  const cases: Array<[string, string | null]> = [
    ["uptime -p", null],
    ["df -h | grep /data", "|"],
    ["make && make install", "&&"],
    ["echo a > /tmp/x", ">"],
    ["ls /var/log/*.log", "*"],
    ["echo $HOME", "$"],
    [`echo "$HOME"`, "$"],
    [`echo '$HOME | x'`, null],
    ["cat ~/.profile", "~"],
    ["sleep 5 &", "&"],
    [`curl "https://example.com/?a=1&b=2"`, null],
    ["curl https://example.com/?a=1&b=2", null],
    ["find . -name x -exec rm {} \\;", null],
    ["echo 5$", null],
  ];
  for (const [command, found] of cases) {
    expect(shellSyntaxIn(command), command).toBe(found);
  }
});
