import { useRef, useState, type FormEvent } from "react";
import { freezeBackupJob } from "../../backups/backupJob";
import {
  NEW_BACKUP_SCOPE,
  scopeProblem,
  type BackupScopeDraft,
} from "../../backups/backupScope";
import { ServerPicker, TargetSummary } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { signJob } from "../../frozenJob";
import { useDiscard } from "../../hooks/useDiscard";
import { useJobAttempt } from "../../hooks/useJobAttempt";
import { useServerResolution } from "../../hooks/useServerResolution";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../jobMaxTimeout";
import {
  nothingToRunText,
  planRun,
  runnableCount,
  serverCount,
} from "../../runTargets";
import type { CreateJobResponse } from "../../types";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import { FormPart } from "../automation/FormPart";
import { ScopeField } from "./ScopeField";

/**
 * Backs up servers once, right away. It changes nothing on them, so the button
 * of the form is the confirmation.
 */
export function BackUpNowSheet({
  initialScope = NEW_BACKUP_SCOPE,
  initialServers = "",
  onClose,
  onStarted,
}: {
  initialScope?: BackupScopeDraft;
  /** A selector expression. */
  initialServers?: string;
  onClose: () => void;
  onStarted: (job: CreateJobResponse) => void;
}) {
  const { dashboard, privilege } = useConsole();
  const [servers, setServers] = useState(initialServers);
  const [scope, setScope] = useState(initialScope);
  const [attempted, setAttempted] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [leaveOutOffline, setLeaveOutOffline] = useState(false);
  const resolution = useServerResolution(servers);
  const plan = planRun(resolution.servers, { leaveOutOffline });
  const count = runnableCount(plan);
  const attempt = useJobAttempt();
  const discard = useDiscard({
    dirty:
      servers !== initialServers ||
      JSON.stringify(scope) !== JSON.stringify(initialScope),
    title: "Discard this backup?",
    unsaved: "This backup has not been started.",
  });

  const wrongServers = (() => {
    switch (resolution.state) {
      case "none":
        return "Choose at least one server";
      case "checking":
        return null;
      case "ready":
        return nothingToRunText(plan);
      default:
        return resolution.error;
    }
  })();
  const wrongScope = scopeProblem(scope);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (starting) return;
    setAttempted(true);
    if (wrongScope || wrongServers) focusFirstMistake(formRef.current);
    // What is on screen is what gets sent, so it has to be complete.
    if (wrongScope || wrongServers || resolution.state !== "ready") return;
    setStarting(true);
    setError(null);
    try {
      const material = await privilege.ensure(
        `to back up ${serverCount(plan.submitted.length)}`,
      );
      if (!material) return;
      const job = attempt.of(freezeBackupJob(servers, plan.submitted, scope));
      const started = await dashboard.createJob(await signJob(job, material));
      attempt.answered();
      onStarted(started);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setStarting(false);
    }
  }

  return (
    <Sheet
      closeDisabled={starting}
      footer={
        <>
          <Button onClick={() => void discard(onClose)}>Cancel</Button>
          <Button
            busy={starting || resolution.state === "checking"}
            form="backup-form"
            type="submit"
            variant="primary"
          >
            Back up {count > 0 ? serverCount(count) : "now"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void discard(onClose)}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        formRef.current
          ?.querySelector<HTMLElement>(".serverPickerOpen")
          ?.focus();
      }}
      open
      size="lg"
      title="Back up now"
    >
      <form
        className="autoForm"
        id="backup-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        <ServerPicker
          error={attempted ? wrongServers : null}
          onChange={setServers}
          resolution={resolution}
          value={servers}
        />
        {resolution.state === "ready" && resolution.servers.length > 0 && (
          <TargetSummary
            leaveOutOffline={leaveOutOffline}
            onLeaveOutOfflineChange={setLeaveOutOffline}
            servers={resolution.servers}
            waitSecs={DEFAULT_MAX_JOB_TIMEOUT_SECS}
          />
        )}
        <FormPart title="What to back up">
          <ScopeField
            error={attempted ? (wrongScope ?? undefined) : undefined}
            onChange={setScope}
            scope={scope}
          />
        </FormPart>
        {error && (
          <Notice title="The backup was not started" tone="bad">
            {error}
          </Notice>
        )}
      </form>
    </Sheet>
  );
}
