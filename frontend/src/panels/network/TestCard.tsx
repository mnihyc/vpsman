import { useRef } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { Sparkline } from "../../components/charts";
import { JobLink, useServers } from "../../console/navigation";
import { targetReason } from "../../jobLabels";
import { useByteCountFormatter } from "../../panelDisplay";
import { serverReach } from "../../runTargets";
import { formatShare } from "../../servers/serverWords";
import { otherSide } from "../../tunnelEnds";
import { cannotPingText, pingProblem } from "../../tunnelReasons";
import type { TunnelEndpointSide, TunnelPlanRecord } from "../../types";
import { Button, Field, Select, TextInput } from "../../ui/controls";
import { Notice, Status } from "../../ui/display";
import { Disclosure, Panel } from "../../ui/page";
import { HeldBack } from "../jobs/HeldBack";
import { lossPercent, megabits, milliseconds } from "./networkText";
import type { TestRun, TestRunJob } from "./testMemory";
import type { PingResult, SpeedResult, TestResult } from "./testResults";
import type { EndChoice, SpeedChoice, TunnelTest } from "./tunnelTest";
import { useNetworkAccess } from "./useNetworkAccess";
import type { TunnelTestControls } from "./useTunnelTest";

/** Measures a tunnel now. Results stay here and also land in the history. */
export function TestCard({
  controls,
  plan,
}: {
  controls: TunnelTestControls;
  plan: TunnelPlanRecord;
}) {
  const { name } = useServers();
  const { testReason } = useNetworkAccess();
  const left = name(plan.left_client_id);
  const right = name(plan.right_client_id);
  const { ends, error, options, preparing, run, running, speed } = controls;
  const stuck = waitingServers(run?.jobs ?? []);
  const waiting =
    (running || preparing) && !controls.review
      ? stuck.length > 0
        ? `The last test still waits for ${stuck.map(name).join(" and ")}`
        : "Wait until the running test is finished"
      : null;
  const off = plan.enabled ? null : "Turn the tunnel on before you test it";
  return (
    <Panel title="Test">
      <div className="netTest">
        <div className="netTestRow">
          <Select
            aria-label="Test from"
            onChange={(event) =>
              controls.setEnds(event.target.value as EndChoice)
            }
            value={ends}
          >
            <option value="both">From both servers</option>
            <option value="left">From {left}</option>
            <option value="right">From {right}</option>
          </Select>
          <Button
            busy={preparing === "ping"}
            disabledReason={testReason ?? off ?? waiting}
            onClick={() => controls.start("ping")}
          >
            Ping
          </Button>
          <Button
            busy={preparing === "status"}
            disabledReason={testReason ?? waiting}
            onClick={() => controls.start("status")}
            tooltip="Asks the server whether the interface and routes are in place. Works without unlocking."
          >
            Check
          </Button>
        </div>
        <div className="netTestRow">
          <Select
            aria-label="Speed test direction"
            onChange={(event) =>
              controls.setSpeed(event.target.value as SpeedChoice)
            }
            value={speed}
          >
            <option value="both">Both directions</option>
            <option value="left_to_right">
              {left} to {right}
            </option>
            <option value="right_to_left">
              {right} to {left}
            </option>
          </Select>
          <Button
            busy={preparing === "speed" && !controls.review}
            disabledReason={testReason ?? off ?? waiting}
            onClick={() => controls.start("speed")}
          >
            Speed test
          </Button>
        </div>
        <Disclosure
          daily="tunnel.testOptions"
          label="Options"
          needed={
            Object.keys(controls.optionErrors).length > 0 &&
            controls.optionErrors
          }
          summary={`${options.pingCount} pings, ${options.speedSeconds} s of speed test`}
        >
          <TestOptionFields controls={controls} />
        </Disclosure>
        {error && !controls.review && (
          <Notice
            title={`The test ${error.mayRun ? "may not have started" : "did not start"}`}
            tone="bad"
          >
            {error.text}
          </Notice>
        )}
        {run && (
          <RunResults onStop={controls.stopWaiting} plan={plan} run={run} />
        )}
      </div>
      <SpeedTestReview controls={controls} plan={plan} />
    </Panel>
  );
}

function TestOptionFields({ controls }: { controls: TunnelTestControls }) {
  const { changeOption, optionErrors: errors, options } = controls;
  return (
    <div className="netTestOptions">
      <Field error={errors.pingCount} label="Pings">
        <TextInput
          inputMode="numeric"
          onChange={(event) => changeOption("pingCount", event.target.value)}
          value={options.pingCount}
        />
      </Field>
      <Field error={errors.pingIntervalMs} label="Time between pings">
        <TextInput
          inputMode="numeric"
          onChange={(event) =>
            changeOption("pingIntervalMs", event.target.value)
          }
          unit="ms"
          value={options.pingIntervalMs}
        />
      </Field>
      <Field error={errors.speedSeconds} label="Speed test runs for">
        <TextInput
          inputMode="numeric"
          onChange={(event) => changeOption("speedSeconds", event.target.value)}
          unit="s"
          value={options.speedSeconds}
        />
      </Field>
      <Field
        error={errors.speedMaxMiB}
        hint="Empty: no limit"
        label="Send at most"
      >
        <TextInput
          inputMode="numeric"
          onChange={(event) => changeOption("speedMaxMiB", event.target.value)}
          unit="MiB"
          value={options.speedMaxMiB}
        />
      </Field>
      <Field
        error={errors.speedRateMbps}
        hint="Empty: no limit"
        label="Not faster than"
      >
        <TextInput
          inputMode="decimal"
          onChange={(event) =>
            changeOption("speedRateMbps", event.target.value)
          }
          unit="Mbps"
          value={options.speedRateMbps}
        />
      </Field>
      <Field
        error={errors.speedPort}
        help="The receiving server listens on this TCP port inside the tunnel until the test ends."
        label="Test port"
      >
        <TextInput
          inputMode="numeric"
          onChange={(event) => changeOption("speedPort", event.target.value)}
          value={options.speedPort}
        />
      </Field>
      <Field error={errors.speedConnectTimeoutMs} label="Connect within">
        <TextInput
          inputMode="numeric"
          onChange={(event) =>
            changeOption("speedConnectTimeoutMs", event.target.value)
          }
          unit="ms"
          value={options.speedConnectTimeoutMs}
        />
      </Field>
      <Field
        error={errors.jobTimeoutSecs}
        help="Applies to every test, also when a server has to connect first."
        label="Give up after"
      >
        <TextInput
          inputMode="numeric"
          onChange={(event) =>
            changeOption("jobTimeoutSecs", event.target.value)
          }
          unit="s"
          value={options.jobTimeoutSecs}
        />
      </Field>
    </div>
  );
}

/* Review -------------------------------------------------------------------- */

function SpeedTestReview({
  controls,
  plan,
}: {
  controls: TunnelTestControls;
  plan: TunnelPlanRecord;
}) {
  const { byId, name } = useServers();
  const formatBytes = useByteCountFormatter();
  // The dialog keeps its words while it closes.
  const last = useRef<TunnelTest | null>(null);
  if (controls.review) last.current = controls.review;
  const review = last.current;
  if (!review) return null;
  const { limits } = review;
  const offline = [plan.left_client_id, plan.right_client_id].filter(
    (id) => byId.get(id)?.status !== "online",
  );
  return (
    <ConfirmationPrompt
      confirmLabel="Run speed test"
      detail={
        <>
          {offline.length > 0 && (
            <p>
              <strong>{offline.map(name).join(" and ")}</strong>{" "}
              {offline.length === 1 ? "is" : "are"} not connected, so the test
              will probably fail.
            </p>
          )}
          <p>
            {limits.speedRateKbps > 0
              ? `It sends up to ${limits.speedRateKbps / 1_000} Mbps.`
              : "It sends data as fast as the tunnel allows."}{" "}
            Other traffic on both servers may slow down.
          </p>
          {plan.input.ospf && plan.input.dynamic_bandwidth && (
            <p>
              Speed tests here affect routing costs for 10 minutes.
              {limits.speedRateKbps > 0 &&
                " A speed limit on the test can lower the bandwidth used for routing."}
            </p>
          )}
        </>
      }
      error={controls.error?.text}
      items={[
        { label: "Direction", value: directionText(review, plan, name) },
        {
          label: "Duration",
          value: `${limits.speedSeconds} s${review.jobs.length > 1 ? " each way" : ""}`,
        },
        {
          label: "Data limit",
          value:
            limits.speedMaxBytes === 0
              ? "None"
              : formatBytes(limits.speedMaxBytes),
        },
        {
          label: "Speed limit",
          value:
            limits.speedRateKbps === 0
              ? "None"
              : `${limits.speedRateKbps / 1_000} Mbps`,
        },
        {
          label: "Port",
          value: `TCP ${limits.speedPort} on the receiving server, open until the test ends`,
        },
        {
          label: "Gives up after",
          value: `${limits.speedConnectTimeoutMs / 1_000} s without a connection, ${limits.jobTimeoutSecs} s in total`,
        },
      ]}
      onCancel={controls.closeReview}
      onConfirm={controls.confirm}
      open={controls.review !== null}
      pending={controls.starting}
      title={`Run a speed test on ${plan.name}?`}
    />
  );
}

function directionText(
  review: TunnelTest,
  plan: TunnelPlanRecord,
  name: (clientId: string) => string,
): string {
  return review.jobs
    .map(({ from }) => fromTo(from, plan, name))
    .join(", then ");
}

function fromTo(
  from: TunnelEndpointSide,
  plan: TunnelPlanRecord,
  name: (clientId: string) => string,
): string {
  return `${name(plan[`${from}_client_id`])} to ${name(plan[`${otherSide(from)}_client_id`])}`;
}

/* Results ------------------------------------------------------------------- */

const TEST_NAMES = {
  ping: "Ping",
  speed: "Speed test",
  status: "Interface check",
} as const;

function RunResults({
  onStop,
  plan,
  run,
}: {
  onStop: () => void;
  plan: TunnelPlanRecord;
  run: TestRun;
}) {
  const { name } = useServers();
  const stuck = waitingServers(run.jobs);
  return (
    <div aria-live="polite" className="netResults">
      {run.jobs.map((job) => {
        const where =
          run.kind === "speed"
            ? fromTo(job.from, plan, name)
            : name(plan[`${job.from}_client_id`]);
        const results = run.results.filter(
          (result) => result.jobId === job.jobId,
        );
        const heard = new Set(results.flatMap(serversHeard));
        const failed = job.targets.filter(
          (target) => !heard.has(target.client_id) && targetReason(target),
        );
        return (
          <div className="netResult" key={job.jobId}>
            <div className="netResultHead">
              <strong>{where}</strong>
              <JobLink id={job.jobId}>Open job</JobLink>
            </div>
            {!job.finished && <RunningLine job={job} kind={run.kind} />}
            {results.map((result, index) => (
              <ResultLine key={index} plan={plan} result={result} />
            ))}
            {job.finished &&
              failed.map((target) =>
                run.kind === "ping" &&
                pingProblem(target.message).cannotPing ? (
                  <Status key={target.client_id} tone="warn">
                    {cannotPingText(name(target.client_id))}
                  </Status>
                ) : (
                  <Status key={target.client_id} tone="bad">
                    {run.kind === "speed" ? `${name(target.client_id)}: ` : ""}
                    {targetReason(target)}
                  </Status>
                ),
              )}
            {job.finished && results.length === 0 && failed.length === 0 && (
              <span className="muted">
                Finished, but the result has not arrived. Open the job to see
                its output.
              </span>
            )}
          </div>
        );
      })}
      {!run.finished && run.jobs.length < run.total && !run.error && (
        <span className="muted">
          {run.total - run.jobs.length} more direction follows
        </span>
      )}
      {stuck.length > 0 && (
        <span>
          <Button
            onClick={onStop}
            size="sm"
            tooltip="Lets you start another test. This one stays in the list of jobs and runs when the server is ready."
          >
            Stop waiting
          </Button>
        </span>
      )}
      {run.error && (
        <Notice
          title={`The ${TEST_NAMES[run.kind].toLowerCase()} the other way ${run.error.mayRun ? "may not have started" : "did not start"}`}
          tone="bad"
        >
          {run.error.text}
        </Notice>
      )}
    </div>
  );
}

/** Their own answer says more than what the job says about them. */
function serversHeard(result: TestResult): readonly string[] {
  return result.kind === "speed" ? result.reporters : [result.clientId];
}

function RunningLine({ job, kind }: { job: TestRunJob; kind: TestRun["kind"] }) {
  const { name } = useServers();
  const waiting = waitingServers([job]);
  const offline = useOffline();
  const away = waiting.filter(offline);
  return (
    <>
      <Status pulse={away.length === 0} tone="info">
        {away.length > 0
          ? `Waiting for ${away.map(name).join(" and ")} to connect`
          : waiting.length > 0
            ? "Waiting for its turn"
            : kind === "status"
              ? "Checking"
              : "Measuring"}
      </Status>
      <HeldBack
        clientIds={waiting.filter((clientId) => !offline(clientId))}
        jobId={job.jobId}
        // The job is followed twice a second, which is too often to ask why.
        version={Math.floor(Date.now() / 15_000)}
      />
    </>
  );
}

/** Every test waits for a moment; only a longer one is worth a word. */
const NORMAL_WAIT_MS = 3_000;

/** The servers where a test has not even begun, although it should have. */
function waitingServers(jobs: readonly TestRunJob[]): string[] {
  return jobs
    .filter(({ finished, sentAt }) => !finished && Date.now() - sentAt > NORMAL_WAIT_MS)
    .flatMap(({ targets }) =>
      targets
        .filter(({ status }) => ["dispatching", "queued"].includes(status))
        .map(({ client_id }) => client_id),
    );
}

function useOffline(): (clientId: string) => boolean {
  const { byId } = useServers();
  return (clientId) => {
    const server = byId.get(clientId);
    return server !== undefined && serverReach(server) === "offline";
  };
}

function ResultLine({
  plan,
  result,
}: {
  plan: TunnelPlanRecord;
  result: TestResult;
}) {
  switch (result.kind) {
    case "ping":
      return <PingLine result={result} />;
    case "speed":
      return <SpeedLine expected={plan.plan.bandwidth_mbps} result={result} />;
    case "status":
      return result.ok ? (
        <Status tone="ok">Interface and routes are in place</Status>
      ) : (
        <>
          {result.reasons.map((reason) => (
            <Status key={reason} tone="warn">
              {reason}
            </Status>
          ))}
          {result.reasons.length === 0 && (
            <Status tone="warn">The server reports a problem</Status>
          )}
        </>
      );
    default:
      return <Status tone={result.ok ? "ok" : "warn"}>{result.message}</Status>;
  }
}

function PingLine({ result }: { result: PingResult }) {
  const average = milliseconds(result.averageMs);
  const loss = lossPercent(result.loss);
  return (
    <>
      <Status tone={result.ok ? "ok" : "bad"}>
        {result.ok
          ? [average ?? "Answered", loss === "0%" ? "no loss" : loss && `${loss} loss`]
              .filter(Boolean)
              .join(", ")
          : (result.reason ?? "Ping fails")}
      </Status>
      <small className="muted num">
        {[
          result.minimumMs !== null &&
            result.maximumMs !== null &&
            `${milliseconds(result.minimumMs)} to ${milliseconds(result.maximumMs)}`,
          result.received !== null &&
            result.sent !== null &&
            `${result.received} of ${result.sent} answered`,
          result.target,
        ]
          .filter(Boolean)
          .join(", ")}
      </small>
    </>
  );
}

function SpeedLine({
  expected,
  result,
}: {
  expected: number;
  result: SpeedResult;
}) {
  const formatBytes = useByteCountFormatter();
  const average = megabits(result.averageMbps);
  const share =
    result.averageMbps !== null && expected > 0
      ? formatShare((result.averageMbps / expected) * 100)
      : null;
  return (
    <>
      <span className="netSpeed">
        <Status tone={result.state === "ok" ? "ok" : result.state === "partial" ? "warn" : "bad"}>
          {average ?? "No measurement"}
        </Status>
        {result.intervals.length > 1 && (
          <Sparkline
            label="Speed per second"
            unit="mbps"
            values={result.intervals}
          />
        )}
      </span>
      <small className="muted num">
        {[
          result.rateLimitKbps !== null && result.rateLimitKbps > 0 &&
            `test capped at ${result.rateLimitKbps / 1_000} Mbps`,
          share !== null && `${share} of the ${expected} Mbps set here`,
          result.minimumMbps !== null &&
            result.maximumMbps !== null &&
            `${megabits(result.minimumMbps)} to ${megabits(result.maximumMbps)}`,
          result.bytes !== null &&
            `${formatBytes(result.bytes)}${result.elapsedMs === null ? "" : ` in ${(result.elapsedMs / 1_000).toFixed(1)} s`}`,
          result.measuredBy === "sender" && "measured by the sender only",
          result.senderMbps !== null &&
            result.averageMbps !== null &&
            Math.abs(result.senderMbps - result.averageMbps) >
              result.averageMbps * 0.05 &&
            `the sender measured ${megabits(result.senderMbps)}`,
        ]
          .filter(Boolean)
          .join(", ")}
      </small>
      {result.messages.map((message) => (
        <span key={message}>{message}</span>
      ))}
    </>
  );
}
