import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { signJob } from "../../frozenJob";
import { useJobAttempt } from "../../hooks/useJobAttempt";
import { durationText } from "../../jobLabels";
import {
  freezeInstalls,
  installBlocked,
  installLimit,
  installLimitProblem,
  providerLabel,
  systemLabel,
  updateCount,
  type ServerUpdates,
} from "../../osUpdates/packagePlans";
import { DEFAULT_STAGES, stagesProblem, wasRefused } from "../../runRequest";
import { serverCount } from "../../runTargets";
import type { CreateJobResponse } from "../../types";
import { DurationInput, Field } from "../../ui/controls";
import { CopyValue, Notice, Time, toast } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { DeliveryOrder } from "../run/RunOptions";
import "../../ui/pages/automation.css";
import "../../ui/pages/jobs.css";

export type InstallSelection = {
  ready: ServerUpdates[];
  excluded: Array<{ id: string; reason: string }>;
};

/** Snapshot once, when asked. Automatic refresh must never substitute a list
 * or add another host halfway through the review. */
export function installSelection(
  rows: readonly ServerUpdates[],
  busy: (id: string) => boolean,
): InstallSelection {
  const ready: ServerUpdates[] = [];
  const excluded: InstallSelection["excluded"] = [];
  for (const row of rows) {
    const reason = busy(row.server.id)
      ? "Already installing"
      : installBlocked(row);
    if (reason) excluded.push({ id: row.server.id, reason });
    else ready.push(row);
  }
  return { ready, excluded };
}

export function InstallReview({
  selection,
  onClose,
  onInstalled,
}: {
  selection: InstallSelection;
  onClose: () => void;
  onInstalled?: (row: ServerUpdates, job: CreateJobResponse) => void;
}) {
  const { ready, excluded } = selection;
  const { dashboard, privilege } = useConsole();
  const { openJob } = useNavigation();
  const { name } = useServers();
  const attempt = useJobAttempt();
  const [seconds, setSeconds] = useState<number | null>(() =>
    installLimit(ready),
  );
  const [staged, setStaged] = useState(false);
  const [order, setOrder] = useState(() => ({
    ...DEFAULT_STAGES,
    firstServer: ready[0].server.id,
  }));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const servers = ready.map((row) => row.server);
  const timeIssue = installLimitProblem(ready, seconds);
  const orderIssue = staged ? stagesProblem(order, servers) : null;
  const one = ready.length === 1 ? ready[0] : null;
  const total = ready.reduce((n, row) => n + row.plan.packages.length, 0);
  const what = updateCount(total);
  // Keep the summary short. The complete list is just below it.
  const preview = one?.plan.packages.slice(0, 12) ?? [];
  const where = one ? name(one.server.id) : serverCount(ready.length);
  const timeout = seconds ?? installLimit(ready);
  const disabled = pending || unanswered;

  async function submit() {
    if (pending || timeIssue || orderIssue) return;
    setError(null);
    setPending(true);
    let sending = false;
    try {
      const job = attempt.of(
        freezeInstalls(ready, timeout, staged ? order : null),
      );
      const key = await privilege.ensure("to install updates on " + where);
      if (!key || !mounted.current) return;
      const signed = await signJob(job, key);
      if (!mounted.current) return;
      sending = true;
      const result = await dashboard.createJob(signed);
      attempt.answered();
      if (!mounted.current) {
        toast({
          action: { label: "Open job", onClick: () => openJob(result.job_id) },
          title: `Installing ${what} on ${where}`,
          tone: "info",
        });
        return;
      }
      onClose();
      if (one && onInstalled) onInstalled(one, result);
      else openJob(result.job_id);
    } catch (reason) {
      if (sending && !mounted.current) {
        toast({
          detail: errorText(reason),
          title: wasRefused(reason)
            ? "The installation you just sent was refused"
            : "The installation you just sent may not have started",
          tone: "bad",
        });
        return;
      }
      if (sending) {
        if (wasRefused(reason)) {
          attempt.answered();
          setUnanswered(false);
        } else setUnanswered(true);
      }
      setError(errorText(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <ConfirmationPrompt
      open
      title={`Install ${what} on ${where}?`}
      confirmLabel={
        unanswered
          ? "Try again"
          : one
            ? `Install ${what}`
            : `Install on ${where}`
      }
      detail={
        one
          ? "The server compares its list with this one first and installs nothing if they differ. It is not restarted, even if the updates need it."
          : "Each server checks its own list first. A changed list stops installation on that server. No server restarts automatically."
      }
      onCancel={onClose}
      onConfirm={submit}
      pending={pending}
      confirmDisabled={!!timeIssue || !!orderIssue}
      size="lg"
      tone="warning"
      error={error}
    >
      {excluded.length > 0 && (
        <Disclosure
          label={`Leaving out ${serverCount(excluded.length)}`}
          needed={excluded.length === 1}
          summary={excluded.length > 1 ? "Show reasons" : undefined}
        >
          {excluded.map((item) => (
            <p key={item.id}>
              <strong>{name(item.id)}</strong> {item.reason}
            </p>
          ))}
        </Disclosure>
      )}
      {one ? (
        <>
          <p className="autoPackageNames">
            {preview.map((p) => p.name).join(", ")}
            {total > preview.length && ` and ${total - preview.length} more`}
          </p>
          <Disclosure
            label="Package versions"
            summary={providerLabel(one.plan.capability?.provider)}
          >
            <PackageList row={one} />
          </Disclosure>
        </>
      ) : (
        <div
          className="autoPlans"
          aria-label="Reviewed package lists"
          role="group"
        >
          {ready.map((row) => (
            <ServerPackages key={row.server.id} row={row} />
          ))}
        </div>
      )}
      <Disclosure
        label="Options"
        needed={timeIssue ?? orderIssue}
        summary={
          durationText(timeout) +
          (one ? "" : staged ? ", in stages" : ", all at once")
        }
      >
        <fieldset
          aria-label="Installation options"
          className="autoPart"
          disabled={disabled}
        >
          <Field label="Time limit per server" error={timeIssue}>
            <DurationInput onChange={setSeconds} value={seconds} />
          </Field>
          {!one && (
            <DeliveryOrder
              servers={servers}
              staged={staged}
              stages={order}
              stagesProblem={orderIssue}
              onStagedChange={setStaged}
              onStagesChange={setOrder}
            />
          )}
        </fieldset>
      </Disclosure>
      {staged && !orderIssue && (
        <p>
          {name(order.firstServer)} runs first.{" "}
          {order.pauseAfterFirst
            ? "Continue from the job to start "
            : "Then start "}
          {order.batchSize >= ready.length - 1
            ? `the remaining ${serverCount(ready.length - 1)}.`
            : `up to ${order.batchSize} at a time.`}
        </p>
      )}
      {unanswered && (
        <Notice tone="warn">
          The job may be running already. Trying again cannot start it twice.
        </Notice>
      )}
    </ConfirmationPrompt>
  );
}

/** Hundreds of packages per server are only built once somebody looks. */
function ServerPackages({ row }: { row: ServerUpdates }) {
  const { name } = useServers();
  const [seen, setSeen] = useState(false);
  const { plan, server } = row;
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setSeen(true);
      }}
    >
      <summary>
        <strong>
          <ChevronRight aria-hidden />
          {name(server.id)}
        </strong>
        <span>
          {systemLabel(plan)} ({providerLabel(plan.capability?.provider)})
        </span>
        <span>{updateCount(plan.packages.length)}</span>
        <span>
          Checked <Time value={plan.observed_at} />
        </span>
        {plan.reboot_required_before && (
          <span className="autoReboot">Restart needed</span>
        )}
      </summary>
      {seen && <PackageList row={row} />}
    </details>
  );
}

function PackageList({ row: { plan } }: { row: ServerUpdates }) {
  return (
    <div className="autoPlan">
      <dl>
        {plan.packages.map((pkg) => (
          <div key={JSON.stringify(pkg)}>
            <dt>
              {pkg.name} {pkg.architecture}
            </dt>
            <dd>
              <code>{pkg.current_version ?? "New"}</code> to{" "}
              <code>{pkg.candidate_version}</code>
            </dd>
          </div>
        ))}
      </dl>
      {plan.plan_hash && <CopyValue label="plan hash" value={plan.plan_hash} />}
    </div>
  );
}
