import { expect, test } from "@playwright/test";
import { ApiResponseError, ApiTransportError } from "../src/api";
import { MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES } from "../src/resumableFileTransfer";
import { sendPatiently } from "../src/patientRequest";
import { describeTransferError } from "../src/panels/remote/transfers/transferErrors";
import {
  managedStateLook,
  managedStateNote,
  plausibleTime,
  processTiming,
} from "../src/panels/remote/processes/managedProcesses";
import {
  EMPTY_START_FORM,
  limitsSummary,
  restartSummary,
  startFormProblems,
  startOperation,
} from "../src/panels/remote/processes/startProcess";
import {
  finishServerJob,
  runServerJob,
  ServerJobAbandoned,
  ServerJobError,
  startServerJob,
} from "../src/panels/remote/serverJob";
import {
  bootText,
  countServices,
  serviceActionAllowed,
  serviceActionOperation,
  serviceActions,
  serviceConfirmation,
  serviceFailureText,
  serviceLimitsText,
  serviceReason,
  serviceStateLook,
  serviceTitle,
  sortServices,
} from "../src/panels/remote/services/serviceModel";
import {
  deviceUse,
  diskCapacity,
  diskTree,
  filesystemRows,
  isUnexpectedlyReadOnly,
  storageLimitsText,
} from "../src/panels/remote/storage/storageModel";
import {
  currentSpeed,
  downloadPlan,
  timeLeftText,
  uploadPlan,
  withSpeedSample,
  type SpeedSample,
} from "../src/panels/remote/transfers/transferChoice";
import type {
  CreateJobRequest,
  CreateJobResponse,
  HostBlockDeviceRecord,
  HostServiceCapabilityRecord,
  HostServiceRecord,
  HostStorageInventoryRecord,
  JobTargetRecord,
  ProcessSupervisorInventoryRecord,
} from "../src/types";

const MIB = 1024 * 1024;
const bytes = (value: number) => `${value / MIB} MiB`;

function service(overrides: Partial<HostServiceRecord> = {}): HostServiceRecord {
  return {
    active_state: "active",
    description: "A web server",
    enabled_state: "enabled",
    load_state: "loaded",
    name: "nginx.service",
    state_reason: null,
    sub_state: "running",
    ...overrides,
  };
}

const systemd: HostServiceCapabilityRecord = {
  can_enable_disable: true,
  can_inventory: true,
  can_read_logs: true,
  can_start_stop_restart: true,
  enable_backend: "systemctl",
  provider: "systemd",
  provider_version: "252",
  reason: null,
  status: "supported",
};

test.describe("services", () => {
  test("offer only what fits the state a service is in", () => {
    expect(serviceActions(service())).toEqual(["restart", "stop", "disable"]);
    expect(
      serviceActions(service({ active_state: "inactive", enabled_state: "disabled" })),
    ).toEqual(["start", "restart", "enable"]);
    expect(
      serviceActions(service({ active_state: "failed", enabled_state: "static" })),
    ).toEqual(["start", "restart"]);
  });

  test("bind an action to the states the person saw", () => {
    const failed = service({ active_state: "failed", enabled_state: "enabled-runtime" });
    const operation = serviceActionOperation("systemd", failed, "restart");
    expect(operation).toEqual({
      action: "restart",
      expected_active_state: "failed",
      expected_enabled_state: "enabled-runtime",
      provider: "systemd",
      service: "nginx.service",
      type: "service_action",
    });
    expect(
      serviceFailureText(
        "command failed: host_service_confirmation_stale: expected active=failed",
      ),
    ).toContain("nothing was done");
    expect(
      serviceFailureText(
        "command failed: host_service_command_failed: service action: Job for nginx.service failed",
      ),
    ).toBe("Job for nginx.service failed.");
  });

  test("say why only where the server knows more than the state", () => {
    expect(
      serviceReason(service({ active_state: "failed", state_reason: "status: crashed" })),
    ).toBe("status: crashed");
    expect(
      serviceReason(
        service({
          active_state: "inactive",
          state_reason: "unit file is installed but not loaded",
          sub_state: "not-loaded",
        }),
      ),
    ).toBeNull();
  });

  test("allow nothing without a supported service manager", () => {
    expect(serviceActionAllowed(systemd, "restart")).toBe(true);
    expect(serviceActionAllowed(null, "restart")).toBe(false);
    expect(serviceActionAllowed({ ...systemd, status: "ambiguous" }, "restart")).toBe(false);
    expect(serviceActionAllowed({ ...systemd, can_enable_disable: false }, "enable")).toBe(false);
    expect(serviceLimitsText(systemd)).toBeNull();
    expect(
      serviceLimitsText({
        ...systemd,
        can_start_stop_restart: false,
        reason: "agent does not run as root",
      }),
    ).toBe(
      "The agent cannot start and stop services here. Agent does not run as root.",
    );
  });

  test("runtime enablement is temporary and a masked unit cannot be started", () => {
    const temporary = service({ enabled_state: "enabled-runtime" });
    expect(bootText(temporary)).toBe("Enabled until reboot");
    expect(serviceActions(temporary)).toEqual(["restart", "stop", "enable"]);
    expect(serviceActions(service({ enabled_state: "masked", active_state: "inactive" }))).toEqual([]);
    expect(serviceActions(service({ enabled_state: "masked-runtime" }))).toEqual(["stop"]);
  });

  test("say what an action means for the server", () => {
    expect(serviceConfirmation(service(), "stop", "edge-1")).toEqual({
      confirmLabel: "Stop nginx",
      detail: "Stops it now. The boot setting stays the same. Another service can start it again.",
      title: "Stop nginx on edge-1?",
      tone: "danger",
    });
    expect(serviceConfirmation(service(), "restart", "edge-1").tone).toBe("normal");
    expect(serviceTitle("nginx.service")).toBe("nginx");
    expect(serviceStateLook(service({ sub_state: "exited" })).label).toBe("Done, ran once");
    expect(bootText(service({ enabled_state: "static" }))).toBe("When needed");
  });

  test("list failed services first", () => {
    const list = sortServices([
      service({ active_state: "inactive", name: "a.service" }),
      service({ name: "b.service" }),
      service({ active_state: "failed", name: "z.service" }),
      service({ name: "c.service", sub_state: "exited" }),
    ]);
    expect(list.map((item) => serviceTitle(item.name))).toEqual(["z", "b", "c", "a"]);
    expect(countServices(list)).toEqual({ all: 4, boot: 4, failed: 1, running: 1 });
  });
});

function managed(
  overrides: Partial<ProcessSupervisorInventoryRecord> = {},
): ProcessSupervisorInventoryRecord {
  return {
    cgroup_cpu_weight: null,
    cgroup_memory_current_bytes: null,
    cgroup_pids_current: null,
    cgroup_process_count: null,
    cgroup_status: null,
    client_id: "edge-1",
    last_exit_code: null,
    last_exit_unix: null,
    last_restart_unix: null,
    limit_effectiveness_status: "enforced",
    name: "worker",
    observed_at: "2026-12-29T02:00:00Z",
    pid: 42,
    process_exit_code: null,
    restart_attempts: 0,
    source_command_type: "process_status",
    source_job_id: "job-1",
    started_unix: Date.UTC(2026, 11, 28, 22, 0, 0) / 1000,
    status: "running",
    stderr_log: null,
    stdout_log: null,
    ...overrides,
  };
}

test.describe("managed processes", () => {
  test("show an uptime only when the clocks make sense", () => {
    expect(processTiming(managed())).toEqual({
      clockWrong: false,
      startedAt: "2026-12-28T22:00:00.000Z",
      uptimeMs: 4 * 3_600_000,
    });
    const future = managed({ started_unix: Date.UTC(2027, 0, 1) / 1000 });
    expect(processTiming(future)).toEqual({ clockWrong: true, startedAt: null, uptimeMs: null });
    expect(managedStateNote(future)).toContain("clock");
    expect(plausibleTime(Date.UTC(2027, 0, 1) / 1000, "2026-12-29T02:00:00Z")).toBeNull();
    expect(processTiming(managed({ observed_at: "nonsense" })).clockWrong).toBe(true);
  });

  test("say what happened to a process", () => {
    const crashed = managed({ last_exit_code: 137, status: "failed_no_retries_remaining" });
    expect(managedStateLook(crashed)).toEqual({ label: "Crashed, gave up", tone: "bad" });
    expect(managedStateNote(crashed)).toBe("Exit code 137");
    expect(
      managedStateNote(managed({ limit_effectiveness_status: "degraded_desired_only" })),
    ).toBe("Limits not enforced");
    expect(managedStateNote(managed())).toBeNull();
  });

  test("start with the same request as before when nothing special is set", () => {
    expect(
      startOperation({
        ...EMPTY_START_FORM,
        command: "/usr/bin/python3 -m http.server '80 80'",
        environment: "PORT=8080\n\n TOKEN=a=b ",
        name: " worker ",
      }),
    ).toEqual({
      argv: ["/usr/bin/python3", "-m", "http.server", "80 80"],
      cwd: null,
      env: { PORT: "8080", TOKEN: "a=b" },
      name: "worker",
      type: "process_start",
    });
  });

  test("add restart rules and limits only when they are chosen", () => {
    const form = {
      ...EMPTY_START_FORM,
      command: "/srv/app",
      memoryMaxMib: 512,
      name: "app",
      noNewPrivileges: true,
      restart: "on_failure" as const,
    };
    expect(startFormProblems(form)).toEqual({});
    expect(startOperation(form)).toMatchObject({
      limits: { memory_max_bytes: 512 * MIB, no_new_privileges: true },
      policy: {
        graceful_stop_secs: 5,
        restart: "on_failure",
        restart_backoff_secs: 5,
        restart_max_retries: 10,
      },
    });
    expect(limitsSummary(form)).toBe("512 MiB memory, no new privileges");
    expect(restartSummary(form)).toBe("Restarted after a crash, up to 10 times");
  });

  test("check the agent's rules while typing", () => {
    const problems = startFormProblems(
      {
        ...EMPTY_START_FORM,
        command: "python3 app.py",
        cpuShares: 1,
        directory: "srv",
        environment: "MY-VAR=1",
        name: "my worker",
        openFilesMax: 8,
        restart: "always",
        restartRetries: 0,
      },
      [],
    );
    expect(Object.keys(problems).sort()).toEqual([
      "command",
      "cpuShares",
      "directory",
      "environment",
      "name",
      "openFilesMax",
      "restartRetries",
    ]);
    expect(
      startFormProblems({ ...EMPTY_START_FORM, command: "/x", name: "worker" }, ["worker"]).name,
    ).toContain("already running");
    expect(
      startFormProblems({ ...EMPTY_START_FORM, command: "/x 'y", name: "a" }).command,
    ).toContain("not closed");
  });
});

function device(overrides: Partial<HostBlockDeviceRecord>): HostBlockDeviceRecord {
  return {
    device_type: "part",
    filesystem_available_bytes: null,
    filesystem_type: null,
    filesystem_used_percent: null,
    filesystem_version: null,
    kernel_name: null,
    label: null,
    major_minor: null,
    model: null,
    mount_points: [],
    name: "",
    parent_path: null,
    path: "",
    read_only: false,
    removable: false,
    serial: null,
    size_bytes: 10,
    transport: null,
    uuid: null,
    ...overrides,
  };
}

test.describe("storage", () => {
  const devices = [
    device({ device_type: "loop", path: "/dev/loop0" }),
    device({ device_type: "disk", path: "/dev/vdb", size_bytes: 50 }),
    device({ filesystem_type: "ext4", filesystem_used_percent: 91, mount_points: ["/"], parent_path: "/dev/vda", path: "/dev/vda1" }),
    device({ device_type: "disk", path: "/dev/vda", size_bytes: 100 }),
    device({ filesystem_type: "swap", mount_points: ["[SWAP]"], parent_path: "/dev/vda", path: "/dev/vda2" }),
    device({ filesystem_type: "xfs", filesystem_used_percent: 12, mount_points: ["/srv/backup", "/srv"], parent_path: "/dev/vdb", path: "/dev/vdb1" }),
    device({ filesystem_type: "ext4", mount_points: ["/old"], path: "/dev/gone1" }),
  ];
  const inventory = {
    capability: {
      available_columns: [],
      can_report_filesystem_usage: true,
      provider: "lsblk_json",
      provider_version: null,
      reason: null,
      status: "supported",
    },
    devices,
  } as unknown as HostStorageInventoryRecord;

  test("lists the fullest filesystem first and never invents a figure", () => {
    expect(
      filesystemRows(inventory).map((row) => [row.mountPoint, row.usedPercent]),
    ).toEqual([
      ["/", 91],
      ["/srv", 12],
      ["/old", null],
    ]);
    expect(filesystemRows(inventory)[1].otherMountPoints).toEqual(["/srv/backup"]);
    expect(filesystemRows(null)).toEqual([]);
  });

  test("shows disks with what is on them, loop devices last", () => {
    expect(diskTree(devices).map((row) => `${"-".repeat(row.depth)}${row.device.path}`)).toEqual([
      "/dev/gone1",
      "/dev/vda",
      "-/dev/vda1",
      "-/dev/vda2",
      "/dev/vdb",
      "-/dev/vdb1",
      "/dev/loop0",
    ]);
    expect(diskCapacity(devices)).toEqual({ bytes: 150, disks: 2 });
    expect(deviceUse(devices[4])).toBe("Swap");
    expect(deviceUse(devices[2])).toBe("ext4 at /");
  });

  test("lists a volume over two disks once", () => {
    const tree = diskTree([
      device({ device_type: "disk", path: "/dev/a" }),
      device({ device_type: "disk", path: "/dev/b" }),
      device({ device_type: "raid1", parent_path: "/dev/a", path: "/dev/md0" }),
      device({ device_type: "raid1", parent_path: "/dev/b", path: "/dev/md0" }),
    ]);
    expect(tree.filter((row) => row.device.path === "/dev/md0")).toHaveLength(1);
  });

  test("finds the mount of a btrfs volume, which has a number of its own", () => {
    const volume = device({
      filesystem_type: "btrfs",
      filesystem_used_percent: 40,
      major_minor: "254:2",
      mount_points: ["/data"],
      path: "/dev/vda2",
    });
    const mount = {
      filesystem_type: "btrfs",
      major_minor: "0:28",
      mount_id: 1,
      options: [],
      parent_id: 0,
      pseudo: false,
      read_only: true,
      root: "/",
      source: "/dev/vda2",
      target: "/data",
    };
    const [row] = filesystemRows({
      ...inventory,
      devices: [volume],
      mounts: [mount],
    } as unknown as HostStorageInventoryRecord);
    expect(row).toMatchObject({ mountPoint: "/data", readOnly: true });
  });

  test("mentions read-only only where it is a surprise", () => {
    const mount = {
      filesystem_type: "ext4",
      major_minor: "",
      mount_id: 1,
      options: [],
      parent_id: 0,
      pseudo: false,
      read_only: true,
      root: "/",
      source: "/dev/vda1",
      target: "/",
    };
    expect(isUnexpectedlyReadOnly(mount)).toBe(true);
    expect(isUnexpectedlyReadOnly({ ...mount, filesystem_type: "squashfs" })).toBe(false);
    expect(isUnexpectedlyReadOnly({ ...mount, pseudo: true })).toBe(false);
    expect(
      storageLimitsText({
        ...inventory,
        capability: { ...inventory.capability!, reason: "lsblk is not installed", status: "unsupported" },
      }),
    ).toBe("The disks of this server could not be listed. lsblk is not installed.");
  });
});

test.describe("how a file travels", () => {
  const download = (size: number, canSaveToDisk = true, rateLimitKbps = 0) =>
    downloadPlan(size, { canSaveToDisk, rateLimitKbps }, bytes);

  test("depends on its size", () => {
    expect(uploadPlan(8 * MIB, { rateLimitKbps: 0 }, bytes)).toEqual({ kind: "single" });
    expect(uploadPlan(8 * MIB + 1, { rateLimitKbps: 0 }, bytes).kind).toBe("parts");
    expect(uploadPlan(1024 * MIB + 1, { rateLimitKbps: 0 }, bytes)).toMatchObject({
      kind: "refused",
      reason: expect.stringContaining("1024 MiB"),
    });
    expect(download(16 * MIB)).toEqual({ kind: "single" });
    expect(download(16 * MIB + 1)).toEqual({ kind: "parts", save: "browser" });
    expect(download(MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES + 1)).toEqual({
      kind: "parts",
      save: "disk",
    });
    expect(download(MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES + 1, false).kind).toBe("refused");
    expect(download(1024 * MIB + 1).kind).toBe("refused");
  });

  test("a speed limit needs the parted transfer", () => {
    expect(uploadPlan(10, { rateLimitKbps: 100 }, bytes).kind).toBe("parts");
    expect(download(10, true, 100).kind).toBe("parts");
    expect(uploadPlan(0, { rateLimitKbps: 100 }, bytes).kind).toBe("single");
  });

  test("measures the speed of the last ten seconds", () => {
    let samples: SpeedSample[] = [];
    for (let second = 0; second <= 30; second += 1) {
      samples = withSpeedSample(samples, {
        atMs: second * 1_000,
        bytes: second < 15 ? 0 : (second - 15) * 1_000,
      });
    }
    expect(currentSpeed(samples)).toBe(1_000);
    expect(currentSpeed([{ atMs: 0, bytes: 0 }])).toBeNull();
    expect(timeLeftText(95_000, 1_000)).toBe("2 min left");
    expect(timeLeftText(5_000, 1_000)).toBe("a few seconds left");
    expect(timeLeftText(5_000, null)).toBeNull();
  });
});

test.describe("a job on one server", () => {
  const accepted = {
    job_id: "job-7",
    status: "queued",
    target_count: 1,
  } as CreateJobResponse;
  const target = (status: string, message: string | null = null) =>
    [{ client_id: "edge-1", exit_code: null, job_id: "job-7", message, status }] as JobTargetRecord[];

  test("is sent once, frozen to exactly that server", async () => {
    const requests: CreateJobRequest[] = [];
    await startServerJob(
      {
        createJob: async (request) => {
          requests.push(request);
          return accepted;
        },
      },
      {
        clientId: "edge 1",
        confirmed: false,
        maxTimeoutSecs: 45,
        operation: { limit: 512, type: "process_list" },
        privilegeMaterial: null,
      },
    );
    expect(requests).toEqual([
      {
        argv: [],
        command: "process_list",
        confirmed: false,
        destructive: false,
        force_unprivileged: false,
        job_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        max_timeout_secs: 45,
        operation: { limit: 512, type: "process_list" },
        privileged: false,
        selector_expression: 'id:"edge 1"',
        target_client_ids: ["edge 1"],
      },
    ]);
  });

  test("carries a signature when it needs the unlock", async () => {
    const requests: CreateJobRequest[] = [];
    await startServerJob(
      {
        createJob: async (request) => {
          requests.push(request);
          return accepted;
        },
      },
      {
        clientId: "edge-1",
        confirmed: true,
        maxTimeoutSecs: 60,
        operation: { name: "worker", type: "process_stop" },
        privilegeMaterial: { superKeyHex: "11".repeat(32) },
      },
    );
    expect(requests[0]).toMatchObject({
      command: "process_stop",
      confirmed: true,
      destructive: true,
      privileged: true,
    });
    expect(requests[0].privilege_assertion).toBeTruthy();
  });

  test("waits through a state that cannot be read for a moment", async () => {
    let reads = 0;
    const done = await finishServerJob(
      {
        loadJobTargets: async () => {
          reads += 1;
          if (reads === 1) throw new Error("not there yet");
          return target(reads === 2 ? "running" : "completed");
        },
      },
      accepted,
      "edge-1",
    );
    expect(done.status).toBe("completed");
    expect(reads).toBe(3);
  });

  test("ends with the reason in words and the agent's own message", async () => {
    const run = runServerJob(
      {
        createJob: async () => accepted,
        loadJobTargets: async () => target("failed", "command failed: file is not valid UTF-8 text"),
      },
      {
        clientId: "edge-1",
        confirmed: false,
        maxTimeoutSecs: 45,
        operation: { limit: 512, type: "process_list" },
        privilegeMaterial: null,
      },
    );
    const error = await run.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ServerJobError);
    expect(error).toMatchObject({
      detail: "command failed: file is not valid UTF-8 text",
      jobId: "job-7",
      status: "failed",
    });
  });

  test("stops waiting on request and at its limit, and says the job may go on", async () => {
    const api = { loadJobTargets: async () => target("running") };
    await expect(
      finishServerJob(api, accepted, "edge-1", { waitLimitMs: 0 }),
    ).rejects.toThrow("may still be running");
    const left = new AbortController();
    left.abort();
    await expect(
      finishServerJob(api, accepted, "edge-1", { signal: left.signal }),
    ).rejects.toBeInstanceOf(ServerJobAbandoned);
  });
});

test.describe("a control plane with a problem", () => {
  const answered = async (errors: unknown[]) => {
    let sent = 0;
    const outcome = await sendPatiently(async () => {
      sent += 1;
      const error = errors.shift();
      if (error) throw error;
      return "started";
    }, [1, 1]).catch((error: Error) => error);
    return { outcome, sent };
  };

  test("gets the same job again, because its id cannot run twice", async () => {
    const deadlock = new ApiResponseError(500, "job_recording_failed");
    expect(await answered([deadlock, new ApiTransportError()])).toEqual({
      outcome: "started",
      sent: 3,
    });
    expect(await answered([deadlock, deadlock, deadlock])).toEqual({
      outcome: deadlock,
      sent: 3,
    });
    expect(describeTransferError(deadlock).text).toBe(
      "The control plane has a problem and did not take the job. Try again in a moment.",
    );
  });

  test("a changed file is told apart from changed settings", () => {
    const text = (message: string) =>
      describeTransferError(new Error(message)).text;
    for (const settings of [
      "file transfer session metadata does not match start request",
      "file transfer ownership differs from start request",
    ]) {
      expect(text(settings)).toContain("Use the original transfer settings");
    }
    expect(
      text(
        "file transfer download session metadata does not match start request",
      ),
    ).toContain("The file has changed since this transfer began");
  });

  test("is not asked again after it has said no", async () => {
    const refused = new ApiResponseError(409, "agent_not_online");
    expect(await answered([refused])).toEqual({ outcome: refused, sent: 1 });
    const mistake = new Error("not an answer at all");
    expect(await answered([mistake])).toEqual({ outcome: mistake, sent: 1 });
  });

  test("gets the same job id with a new signature", async () => {
    const requests: CreateJobRequest[] = [];
    const job = await startServerJob(
      {
        createJob: async (request) => {
          requests.push(request);
          if (requests.length === 1) {
            throw new ApiResponseError(500, "job_recording_failed");
          }
          return { job_id: request.job_id } as CreateJobResponse;
        },
      },
      {
        clientId: "edge-1",
        confirmed: true,
        maxTimeoutSecs: 60,
        operation: { path: "/srv", type: "file_stat" },
        privilegeMaterial: { superKeyHex: "22".repeat(32) },
      },
    );
    const [first, second] = requests;
    expect(job.job_id).toBe(first.job_id);
    expect(second).toEqual({
      ...first,
      privilege_assertion: second.privilege_assertion,
    });
    // A signature counts once.
    expect(second.privilege_assertion!.nonce_hex).not.toBe(
      first.privilege_assertion!.nonce_hex,
    );
  });
});
