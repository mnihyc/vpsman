import { expect, test } from "@playwright/test";
import { browserDataGroup } from "../src/panels/settings/browserData";
import {
  CONTROL_PLANE_SETTINGS,
  controlPlaneCombinedProblems,
  controlPlaneSetting,
  restartNeeded,
  serviceNames,
  unknownControlPlaneKeys,
  UNUSED_KEY,
} from "../src/panels/settings/controlPlaneSettings";
import { parseRouteHash, resolveRoute, routeHash } from "../src/console/routes";
import {
  controlPlaneHealth,
  controlPlaneProblems,
  counterIncrease,
  gatewayLosses,
} from "../src/panels/settings/healthRules";
import {
  editSuiteDocument,
  restoreSuiteValue,
  suiteDifferences,
  suiteTextProblem,
  suiteValues,
  withoutSecrets,
} from "../src/panels/settings/suiteDocument";
import { settingProblem } from "../src/panels/config/settingValues";
import { suiteConfigKeys } from "./support/suiteConfigFixtures";
import type {
  SystemDashboardRecord,
  SystemMetricSeriesRecord,
} from "../src/types";

const SHIPPED = `version = 1

[api]
bind = "127.0.0.1:8080"
# Username failures are shared across all IPs; IP failures across all usernames.
operator_auth_username_failed_attempt_limit = 8 # keep both alike
operator_auth_ip_failed_attempt_limit = 8
trusted_proxy_cidrs = [
  "10.0.0.0/8", # office
  "::1/128",
]

[network]
tunnel_ipv4_allocation_pool_cidr = ""

[capacity]
# Sizes foreground request capacity.
api_db_pool = 32
`;

test.describe("the control plane file", () => {
  test("changes one line and keeps every comment", () => {
    const edited = editSuiteDocument(
      SHIPPED,
      "api.operator_auth_username_failed_attempt_limit",
      12,
    );
    expect(edited.keptComments).toBe(true);
    expect(edited.text).toBe(
      SHIPPED.replace("limit = 8 # keep", "limit = 12 # keep"),
    );
    const list = editSuiteDocument(SHIPPED, "api.trusted_proxy_cidrs", [
      "10.0.0.0/8",
    ]);
    expect(list.keptComments).toBe(true);
    expect(suiteValues(list.text)).toMatchObject({
      api: { trusted_proxy_cidrs: ["10.0.0.0/8"] },
    });
    expect(list.text).toContain("# Username failures are shared");
  });

  test("adds a value to its section and removes it again", () => {
    const added = editSuiteDocument(SHIPPED, "capacity.worker_db_pool", 16);
    expect(added).toEqual({
      keptComments: true,
      text: `${SHIPPED}worker_db_pool = 16\n`,
    });
    expect(
      editSuiteDocument(added.text, "capacity.worker_db_pool", undefined).text,
    ).toBe(SHIPPED);
    const newSection = editSuiteDocument(SHIPPED, "worker.tick_secs", 10);
    expect(newSection.text).toBe(`${SHIPPED}\n[worker]\ntick_secs = 10\n`);
  });

  test("undo of the last edit gives back the file as it was", () => {
    const removed = editSuiteDocument(SHIPPED, "api.bind", undefined);
    expect(removed.text).not.toContain("127.0.0.1:8080");
    expect(restoreSuiteValue(removed.text, SHIPPED, "api.bind")).toEqual({
      keptComments: true,
      text: SHIPPED,
    });
    const two = editSuiteDocument(removed.text, "capacity.api_db_pool", 64);
    const one = restoreSuiteValue(two.text, SHIPPED, "api.bind");
    expect(suiteDifferences(suiteValues(SHIPPED), suiteValues(one.text))).toEqual([
      { after: 64, before: 32, key: "capacity.api_db_pool" },
    ]);
  });

  test("says so when an unusual notation costs the comments", () => {
    const inline = 'version = 1\napi = { bind = "127.0.0.1:1" } # inline\n';
    const edited = editSuiteDocument(inline, "api.bind", "127.0.0.1:2");
    expect(edited.keptComments).toBe(false);
    expect(suiteValues(edited.text)).toEqual({
      api: { bind: "127.0.0.1:2" },
      version: 1,
    });
  });

  test("text in quotes never confuses the search for a line", () => {
    const tricky =
      'version = 1\n[gateway]\ngateway_id = "a # b [x] = \\" c" # note\napi_url = \'http://api\'\n';
    const edited = editSuiteDocument(tricky, "gateway.gateway_id", "edge");
    expect(edited).toEqual({
      keptComments: true,
      text: 'version = 1\n[gateway]\ngateway_id = "edge" # note\napi_url = \'http://api\'\n',
    });
    expect(suiteTextProblem("version = ")).not.toBeNull();
    expect(suiteTextProblem(tricky)).toBeNull();
  });

  test("the password of the database is hidden however the file writes it", () => {
    const address = "postgres://vpsman:hunter2@db:5432/vpsman";
    for (const text of [
      `[database]\npostgres_url = "${address}" # main\n`,
      `database.postgres_url = '${address}'\n`,
      `database = { postgres_url = "${address}" }\n`,
      `[database]\n"postgres_url" = """${address}"""\n`,
      `[database]\npostgres_url = "host=db password=hunter2"\n`,
      `[database]\n# postgres_url = "${address}"\nmigrations_dir = "/x"\n`,
    ]) {
      const shown = withoutSecrets(text);
      expect(shown, text).not.toContain("hunter2");
      expect(shown, text).toContain("(hidden)");
      expect(suiteTextProblem(shown), text).toBeNull();
    }
    expect(withoutSecrets(SHIPPED)).toBe(SHIPPED);
  });
});

test.describe("control plane settings", () => {
  test("name every value the control plane's file may hold", () => {
    expect(
      [
        ...CONTROL_PLANE_SETTINGS.map((setting) => setting.key),
        UNUSED_KEY,
      ].sort(),
    ).toEqual([...suiteConfigKeys].sort());
  });

  test("defaults pass their own checks", () => {
    for (const spec of CONTROL_PLANE_SETTINGS) {
      if (spec.defaultValue === undefined) continue;
      expect(settingProblem(spec, spec.defaultValue), spec.key).toBeNull();
    }
  });

  test("ranges are the ones the control plane enforces", () => {
    const problem = (key: string, value: string | number | string[]) =>
      settingProblem(controlPlaneSetting(key)!, value);
    expect(problem("capacity.dispatcher_batch", 501)).toBe(
      "Enter 1 to 500 servers.",
    );
    expect(problem("api.trusted_proxy_cidrs", ["10.0.0.0/8", "x"])).toBe(
      "Line 2: Enter a network such as 10.0.0.0/8.",
    );
    expect(problem("network.tunnel_ipv4_allocation_pool_cidr", "10.0.0.1/32")).toBe(
      "The network needs at least two addresses.",
    );
    expect(problem("network.tunnel_ipv6_allocation_pool_cidr", "10.0.0.0/8")).toContain(
      "IPv6",
    );
    expect(problem("network.tunnel_ipv6_allocation_pool_cidr", "fd00::/64")).toBeNull();
    expect(problem("gateway.bind", "[::]:9443")).toBeNull();
    expect(
      controlPlaneCombinedProblems(
        (key) =>
          ({ "worker.schedule_job_max_timeout_secs": 7200 })[key as never] as
            | number
            | undefined,
      ),
    ).toHaveProperty(["worker.schedule_job_max_timeout_secs"]);
  });

  test("an address is fine only when the service that reads it starts with it", () => {
    const addresses: Record<string, { bad: string[]; good: string[] }> = {
      "api.bind": {
        bad: ["localhost:8080", "127.0.0.1", "127.0.0.1:0", "::1:8080"],
        good: ["127.0.0.1:8080", "[::]:8080"],
      },
      "api.gateway_control_url": {
        bad: ["https://gateway:9444", "http://gateway", "unix:", "unix://"],
        good: ["unix:/run/gateway.sock", "http://gateway:9444"],
      },
      "gateway.api_url": {
        bad: ["https://api:8080", "unix:/run/api.sock", "http://api"],
        good: ["http://api:8080", "http://[::1]:8080/base"],
      },
      "gateway.bind": {
        bad: ["9443", ":9443", "http://edge:9443", "edge:99999"],
        good: ["0.0.0.0:9443", "[::]:9443", "edge.example.com:9443"],
      },
      "gateway.control_bind": {
        bad: ["http://127.0.0.1:9444", "/run/gateway.sock"],
        good: ["unix:./runtime/gateway.sock", "127.0.0.1:9444"],
      },
      "storage.object_bucket": {
        bad: ["Files", "my.bucket", "ab", "-files"],
        good: ["vpsman-files"],
      },
      "storage.object_endpoint": {
        bad: [
          "http://minio:9000",
          "https://key@s3.example.com",
          "s3.example.com",
          "unix:/run/s3.sock",
        ],
        good: [
          "https://s3.example.com",
          "https://s3.example.com:9000/files",
          "http://localhost:9000",
          "http://127.0.0.1:9000",
        ],
      },
    };
    for (const [key, { bad, good }] of Object.entries(addresses)) {
      const spec = controlPlaneSetting(key)!;
      for (const value of good) {
        expect(settingProblem(spec, value), `${key} ${value}`).toBeNull();
      }
      for (const value of bad) {
        expect(settingProblem(spec, value), `${key} ${value}`).not.toBeNull();
      }
    }
  });

  test("object storage is complete or unused, because a part of it stops the services", () => {
    const bucket = { "storage.object_bucket": "vpsman-files" };
    const check = (
      values: Record<string, string>,
      environment?: Record<string, string>,
    ) =>
      Object.keys(controlPlaneCombinedProblems((key) => values[key], environment));
    expect(check({})).toEqual([]);
    expect(check(bucket)).toContain("storage.object_bucket");
    // A folder wins, and then nothing else is read.
    expect(
      check({ ...bucket, "storage.backup_object_store_dir": "/srv/files" }),
    ).toEqual([]);
    const address = { "storage.object_endpoint": "https://s3.example.com" };
    expect(check({ ...bucket, ...address })).toContain(
      "storage.object_endpoint",
    );
    expect(
      check(
        { ...bucket, ...address },
        {
          "secrets.object_access_key_file": "VPSMAN_OBJECT_ACCESS_KEY",
          "secrets.object_secret_key_file": "VPSMAN_OBJECT_SECRET_KEY",
        },
      ),
    ).toEqual([]);
  });

  test("the control plane decides what needs a restart", () => {
    const validation = { restart_required_fields: ["secrets.*", "api.bind"] };
    expect(restartNeeded("secrets.gateway_private_key_file", validation)).toEqual([
      "gateway",
    ]);
    expect(restartNeeded("gateway.bind", validation)).toEqual([]);
    expect(restartNeeded("api.bind", null)).toEqual(["API"]);
    expect(serviceNames(["API", "worker", "API"])).toBe("the API and the worker");
    expect(
      unknownControlPlaneKeys(["version", "api.bind", "api.nope", UNUSED_KEY]),
    ).toEqual(["api.nope"]);
  });
});

test.describe("control plane health", () => {
  function series(metric: string, values: number[]): SystemMetricSeriesRecord {
    return {
      label: metric,
      metric,
      points: values.map((latest_value, index) => ({
        avg_value: latest_value,
        bucket_start: new Date(index * 60_000).toISOString(),
        latest_value,
        max_value: latest_value,
        sample_count: 1,
      })),
      unit: "events",
    };
  }

  function dashboard(
    change: (record: SystemDashboardRecord) => void = () => undefined,
  ): SystemDashboardRecord {
    const none = { global_queue_full: 0, target_queue_full: 0, expired: 0 };
    const record: SystemDashboardRecord = {
      bucket_secs: 60,
      capacity: {
        agent_offline_timeout_secs: 300,
        api_db_pool: 32,
        control_deadline_grace_secs: 30,
        dispatch_ack_secs: 30,
        dispatcher_batch: 128,
        dispatcher_in_flight: 64,
        event_post_secs: 15,
        gateway_telemetry_in_flight: 8,
        internal_http_read_secs: 15,
        max_job_timeout_secs: 3600,
        schedule_job_max_timeout_secs: 3600,
        worker_db_pool: 8,
      },
      current: {
        cancellations: { acked: 0, awaiting_ack: 0, requested: 0, sent: 0 },
        db_pool: {
          idle_connections: 4,
          in_use_connections: 4,
          max_connections: 32,
          open_connections: 8,
        },
        dispatch: {
          active_jobs: 0,
          queue_depth: 0,
          queued_jobs: 0,
          retried_targets: 0,
          running_jobs: 0,
          total_dispatch_attempts: 0,
        },
        gateway_events: {
          active_queues: 0,
          critical_failures: 0,
          critical_failures_by_reason: none,
          current_queue_depth: 0,
          delivered_events: 10,
          dropped_by_kind: {
            command_output: 0,
            lifecycle: 0,
            other: 0,
            telemetry: 0,
            terminal_output: 0,
          },
          dropped_by_reason: { ...none, coalesced: 0, protocol_conflict: 0 },
          dropped_events: 0,
          expired_events: 0,
          oldest_event_age_secs: null,
          queued_events: 0,
          rejected_agent_connections: 0,
          retained_output_truncated_events: 0,
          retry_attempts: 0,
          status: "live",
          telemetry_admission_active: 0,
          telemetry_admission_limit: 8,
          telemetry_admission_waiting: 0,
          telemetry_dropped_events: 0,
        },
        targets: {
          active: 0,
          agent_lost_last_24h: 0,
          agent_timeout_last_24h: 0,
          canceled_last_24h: 0,
          control_timeout_last_24h: 0,
          deadline_expired_active: 0,
          dispatching: 0,
          queued: 0,
          running: 0,
        },
      },
      effective_points: 1,
      effective_resolution_secs: 60,
      generated_at: "2026-01-01T00:00:00Z",
      notes: [],
      requested_step_secs: 60,
      series: [],
      window: "1d",
    };
    change(record);
    return record;
  }

  test("is silent while everything is normal or nothing is known", () => {
    expect(controlPlaneProblems(null)).toEqual([]);
    expect(controlPlaneProblems(dashboard())).toEqual([]);
    expect(controlPlaneHealth(dashboard()).map((area) => area.tone)).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
  });

  test("counts refused output once and never confuses retries with lost events", () => {
    const record = dashboard((next) => {
      const events = next.current.gateway_events;
      events.refused_outputs = 2;
      events.dropped_by_kind.command_output = 2;
      events.retry_attempts = 100;
      next.series = [
        series("gateway_events.refused_outputs", [0, 2]),
        series("gateway_events.dropped_by_kind.command_output", [0, 2]),
        series("gateway_events.retry_attempts", [0, 100]),
      ];
    });
    expect(gatewayLosses(record)).toMatchObject({ serious: 2, refused: 2 });
    const note = () =>
      controlPlaneHealth(record).find((item) => item.id === "gateway")?.problem
        ?.note;
    expect(note()).toContain("The API refused 2 events");
    expect(note()).not.toContain("did not take");
    // Another one that did not get through in time is named as well.
    record.current.gateway_events.critical_failures = 1;
    record.series.push(series("gateway_events.critical_failures", [0, 1]));
    expect(note()).toContain("The API refused 2 events");
    expect(note()).toContain("The API did not take 1 event in time");
    record.series = [
      series("gateway_events.critical_failures", [1, 1]),
      series("gateway_events.refused_outputs", [2, 2]),
      series("gateway_events.dropped_by_kind.command_output", [2, 2]),
    ];
    expect(gatewayLosses(record).serious).toBe(0);
  });

  test("a report of a replaced agent connection is not a lost result", () => {
    const record = dashboard((next) => {
      const events = next.current.gateway_events;
      events.dropped_by_kind.lifecycle = 4;
      events.dropped_by_reason.protocol_conflict = 4;
      next.series = [
        series("gateway_events.dropped_by_kind.lifecycle", [0, 4]),
      ];
    });
    expect(gatewayLosses(record).serious).toBe(0);
    expect(controlPlaneProblems(record)).toEqual([]);
    // One that expired is lost, whatever its kind.
    record.current.gateway_events.critical_failures = 1;
    record.series.push(series("gateway_events.critical_failures", [0, 1]));
    expect(gatewayLosses(record).serious).toBe(1);
  });

  test("an old loss or a retry does not warn forever", () => {
    const record = dashboard((next) => {
      const events = next.current.gateway_events;
      events.status = "unhealthy";
      events.critical_failures = 3;
      events.retry_attempts = 40;
      events.dropped_by_reason.global_queue_full = 3;
      next.series = [
        series("gateway_events.critical_failures", [3, 3, 3]),
        series("gateway_events.dropped_by_reason.global_queue_full", [3, 3]),
      ];
    });
    const gateway = () =>
      controlPlaneHealth(record).find((area) => area.id === "gateway");
    expect(gateway()).toMatchObject({ problem: null, tone: "ok" });
    record.current.gateway_events.critical_failures = 5;
    expect(gatewayLosses(record).serious).toBe(2);
    expect(gateway()).toMatchObject({
      problem: { title: "The gateway lost events" },
      state: "Lost 2 events",
      tone: "bad",
    });
    // Home has no history, so a loss must not come and go with the last page.
    expect(controlPlaneProblems(record)).toEqual([]);
  });

  test("a few dropped metric reports are no news, many are", () => {
    const gateway = (delivered: number, dropped: number) =>
      controlPlaneHealth(
        dashboard((next) => {
          next.current.gateway_events.delivered_events = delivered;
          next.current.gateway_events.telemetry_dropped_events = dropped;
          next.current.gateway_events.retained_output_truncated_events = 40;
          next.series = [
            series("gateway_events.delivered_events", [0]),
            series("gateway_events.telemetry_dropped_events", [0]),
            series("gateway_events.retained_output_truncated_events", [0]),
          ];
        }),
      ).find((area) => area.id === "gateway")!;
    // The next report replaces a dropped one, and long output is cut on purpose.
    expect(gateway(30, 1).problem).toBeNull();
    expect(gateway(5_000, 40).problem).toBeNull();
    expect(gateway(900, 100)).toMatchObject({
      problem: {
        note: expect.stringContaining("100 metric reports in the selected period, 10%"),
      },
      state: "Drops metrics",
      tone: "warn",
    });
  });

  test("jobs that ran out of time are no problem of the worker", () => {
    const record = dashboard((next) => {
      next.current.targets.agent_timeout_last_24h = 2;
      next.current.targets.control_timeout_last_24h = 9;
    });
    expect(
      controlPlaneHealth(record).find((area) => area.id === "worker"),
    ).toMatchObject({ problem: null, state: "Closes jobs on time", tone: "ok" });
  });

  test("a restart of the gateway starts the counters again", () => {
    expect(counterIncrease([{ latest_value: 7 }, { latest_value: 9 }], 1)).toBe(3);
    expect(counterIncrease([], 5)).toBe(0);
    expect(counterIncrease([{ latest_value: 2 }], null)).toBe(0);
  });

  test("limits are named, worst first", () => {
    const record = dashboard((next) => {
      next.current.db_pool.in_use_connections = 24;
      next.current.dispatch.queue_depth = 128;
      next.current.targets.deadline_expired_active = 1;
      next.current.targets.control_timeout_last_24h = 9;
    });
    expect(controlPlaneProblems(record)).toEqual([
      {
        id: "worker",
        note: "1 server is past the time limit of a job that is still open. Check that the worker is running.",
        title: "Jobs are not being closed",
        tone: "bad",
      },
      {
        id: "jobs",
        note: "128 servers wait, and at most 64 are worked on at once.",
        title: "Jobs are waiting to start",
        tone: "bad",
      },
      {
        id: "database",
        note: "The API uses 24 of 32. Pages and jobs slow down when none is left.",
        title: "Database connections are running out",
        tone: "warn",
      },
    ]);
    // The headline of an area is about its problem, too.
    expect(controlPlaneHealth(record).map((area) => area.state)).toEqual([
      "Delivers without delay",
      "1 server past the time limit",
      "24 of 32 connections in use",
      "128 waiting, 0 running",
    ]);
  });

  test("a gateway that does not answer comes before the queue it causes", () => {
    const record = dashboard((next) => {
      next.current.gateway_events.status = "unavailable";
      next.current.gateway_events.critical_failures = null;
      next.current.dispatch.queue_depth = 200;
    });
    expect(controlPlaneProblems(record)).toMatchObject([
      { id: "gateway", title: "The gateway does not answer", tone: "bad" },
      { id: "jobs", tone: "bad" },
    ]);
  });

  test("a problem has an address on the Health page", () => {
    const record = dashboard((next) => {
      next.current.gateway_events.status = "unavailable";
    });
    const [{ id }] = controlPlaneProblems(record);
    const route = resolveRoute("System", "overview", { tab: id });
    expect(routeHash(route)).toBe("#/settings/health/gateway");
    // The area must not change which data the page loads.
    expect(parseRouteHash("#/settings/health/gateway")).toMatchObject({
      subpage: "overview",
      tab: "gateway",
      view: "System",
    });
  });

  test("late events warn first and turn serious", () => {
    const after = (seconds: number) =>
      controlPlaneProblems(
        dashboard((next) => {
          next.current.gateway_events.current_queue_depth = 4;
          next.current.gateway_events.oldest_event_age_secs = seconds;
        }),
      ).map((problem) => problem.tone);
    expect(after(59)).toEqual([]);
    expect(after(60)).toEqual(["warn"]);
    expect(after(300)).toEqual(["bad"]);
    // An event that waits cannot be delivered without delay.
    const [gateway] = controlPlaneHealth(
      dashboard((next) => {
        next.current.gateway_events.current_queue_depth = null;
        next.current.gateway_events.oldest_event_age_secs = 90;
      }),
    );
    expect(gateway.state).toBe(
      "1 event waiting, the oldest for 1 minute 30 seconds",
    );
  });
});

test("resetting browser data never touches sign-in or the unlock key", () => {
  expect(browserDataGroup("vpsman.authSession.v1")).toBeNull();
  expect(browserDataGroup("vpsman.privilegeGrant")).toBeNull();
  expect(browserDataGroup("vpsman.privilegeVault")).toBeNull();
  expect(browserDataGroup("vpsman.accessToken")).toBeNull();
  expect(browserDataGroup("other.key")).toBeNull();
  expect(browserDataGroup("vpsman.appearance")).toBe("appearance");
  expect(browserDataGroup("vpsman.fleetViews")).toBe("views");
  expect(browserDataGroup("vpsman.grid.jobs.history:v2")).toBe("tables");
  expect(browserDataGroup("vpsman.config.bulk.selectorExpression")).toBe("choices");
});
