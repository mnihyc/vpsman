import { expect, test } from "@playwright/test";
import { parseSearchExpression } from "../src/searchExpression";
import {
  activeOnServer,
  jobsInTheWay,
  needsServerAlone,
  type ActiveJob,
} from "../src/panels/jobs/jobsInTheWay";

const active = (
  id: string,
  command_type: string,
  status: string,
  minute: number,
): ActiveJob => ({
  job: {
    actor_id: null,
    command_type,
    completed_at: null,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    id,
    max_timeout_secs: 60,
    payload_hash: "",
    privileged: true,
    source_schedule_id: null,
    status: "running",
    target_count: 1,
  },
  status,
});
const names = (jobs: readonly ActiveJob[]) => jobs.map(({ job }) => job.id);

const settings = active("settings", "runtime_config_sync", "queued", 10);
const command = active("command", "shell_argv", "queued", 11);

test("a job that needs the server alone waits for everything before it", () => {
  expect(needsServerAlone("runtime_config_sync")).toBe(true);
  expect(needsServerAlone("scheduled_agent_update_check")).toBe(true);
  expect(needsServerAlone("terminal_open")).toBe(false);
  expect(needsServerAlone("shell_argv")).toBe(false);

  const terminal = active("terminal", "terminal_open", "running", 1);
  const ping = active("ping", "network_probe", "dispatching", 3);
  const earlier = active("earlier", "shell_script", "queued", 5);
  // What runs is named before what only waits, the oldest first.
  expect(
    names(jobsInTheWay(settings.job, [settings, ping, earlier, terminal])),
  ).toEqual(["terminal", "ping"]);
  expect(names(jobsInTheWay(settings.job, [settings, earlier]))).toEqual([
    "earlier",
  ]);
  // Later jobs and finished ones are not in its way.
  expect(
    jobsInTheWay(settings.job, [
      command,
      active("done", "shell_argv", "completed", 2),
    ]),
  ).toEqual([]);
});

test("every other job waits only for those that need the server alone", () => {
  const terminal = active("terminal", "terminal_open", "running", 1);
  expect(jobsInTheWay(command.job, [command, terminal])).toEqual([]);
  // The terminal holds back the settings, and they hold back the command.
  expect(
    names(jobsInTheWay(command.job, [command, terminal, settings])),
  ).toEqual(["settings"]);
  const update = active("update", "agent_update_check", "running", 20);
  expect(names(jobsInTheWay(command.job, [command, settings, update]))).toEqual(
    ["update"],
  );
});

test("the question for one server survives unusual ids", () => {
  expect(activeOnServer("v-2")).toBe(
    'target_result = "id = v-2 && status in [queued, dispatching, running]"',
  );
  for (const id of ["v-2", "edge 01", 'a"b']) {
    expect(parseSearchExpression(activeOnServer(id)).error, id).toBeNull();
  }
});
