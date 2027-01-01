import { useState, type FormEvent } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { JobLink } from "../../../console/navigation";
import { errorText } from "../../../errorText";
import { useDiscard } from "../../../hooks/useDiscard";
import {
  Button,
  Checkbox,
  DurationInput,
  Field,
  Select,
  TextArea,
  TextInput,
} from "../../../ui/controls";
import { Notice, toast } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { FormColumns, FormPart } from "../../automation/FormPart";
import type { ServerAccess } from "../access";
import { runServerJob, ServerJobError } from "../serverJob";
import { asSentence } from "../text";
import {
  EMPTY_START_FORM,
  hasLimits,
  startFormProblems,
  startOperation,
  type StartProcessField,
  type StartProcessForm,
} from "./startProcess";

const FORM_ID = "start-process";
/** Starts a program that vpsman keeps running and watches. */
export function StartProcessSheet({
  access,
  clientId,
  onClose,
  onStarted,
  open,
  runningNames,
}: {
  access: ServerAccess;
  clientId: string;
  onClose: () => void;
  onStarted: () => Promise<unknown>;
  open: boolean;
  /** Names that are taken by something that runs. */
  runningNames: readonly string[];
}) {
  const { dashboard, privilege } = useConsole();
  const [form, setForm] = useState<StartProcessForm>(EMPTY_START_FORM);
  const [touched, setTouched] = useState<ReadonlySet<StartProcessField>>(
    new Set(),
  );
  const [withoutLimits, setWithoutLimits] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{
    detail: string | null;
    jobId: string | null;
    text: string;
  } | null>(null);
  const edited = JSON.stringify(form) !== JSON.stringify(EMPTY_START_FORM);
  const discard = useDiscard({
    detail: "Nothing has been started on the server.",
    dirty: open && edited,
    title: "Discard this process?",
    unsaved: "The process has not been started.",
  });

  const problems = startFormProblems(form, runningNames);
  const limitsRefused =
    hasLimits(form) &&
    access.server?.capabilities.can_apply_process_limits === false;
  const shown = (field: StartProcessField) =>
    touched.has(field) ? problems[field] : undefined;
  const change = <F extends StartProcessField>(
    field: F,
    value: StartProcessForm[F],
  ) => {
    setForm((current) => ({ ...current, [field]: value }));
    setProblem(null);
  };
  const touch = (field: StartProcessField) =>
    setTouched((current) => new Set(current).add(field));

  function leave() {
    setForm(EMPTY_START_FORM);
    setTouched(new Set());
    setWithoutLimits(false);
    setProblem(null);
    onClose();
  }

  const close = () => void discard(leave);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(new Set(Object.keys(form) as StartProcessField[]));
    if (Object.keys(problems).length > 0) return;
    const name = form.name.trim();
    const material = await privilege.ensure(
      `to start ${name} on ${access.name}`,
    );
    if (!material) return;
    setBusy(true);
    setProblem(null);
    try {
      await runServerJob(dashboard, {
        clientId,
        confirmed: true,
        forceUnprivileged: limitsRefused && withoutLimits,
        maxTimeoutSecs: 60,
        operation: startOperation(form),
        privilegeMaterial: material,
      });
      toast({ title: `${name} started on ${access.name}` });
      leave();
      await onStarted();
    } catch (error) {
      setProblem(
        error instanceof ServerJobError
          ? {
              detail: error.detail,
              jobId: error.jobId,
              text: `${error.message}.`,
            }
          : { detail: null, jobId: null, text: errorText(error) },
      );
    } finally {
      setBusy(false);
    }
  }

  const text = (field: "command" | "directory" | "environment" | "name") => ({
    onBlur: () => touch(field),
    onChange: (event: { target: { value: string } }) =>
      change(field, event.target.value),
    value: form[field],
  });
  const number = (
    field:
      | "cpuShares"
      | "memoryMaxMib"
      | "openFilesMax"
      | "processesMax"
      | "restartRetries",
  ) => ({
    inputMode: "numeric" as const,
    onBlur: () => touch(field),
    onChange: (event: { target: { value: string } }) => {
      const value = event.target.value.trim();
      change(field, value === "" ? null : Number(value));
    },
    value: form[field] === null ? "" : String(form[field]),
  });

  return (
    <Sheet
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabled={limitsRefused && !withoutLimits}
            disabledReason={access.blocked}
            form={FORM_ID}
            type="submit"
            variant="primary"
          >
            Start process
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={close}
      open={open}
      size="xl"
      title={`Start a process on ${access.name}`}
    >
      <form className="remForm" id={FORM_ID} noValidate onSubmit={submit}>
        {problem && (
          <Notice title="It did not start" tone="bad">
            {problem.text}{" "}
            {problem.detail && problem.detail !== problem.text
              ? asSentence(problem.detail)
              : null}{" "}
            {problem.jobId && (
              <JobLink id={problem.jobId}>Show the job</JobLink>
            )}
          </Notice>
        )}
        <FormColumns>
          <div>
            <Field error={shown("name")} label="Name">
              <TextInput
                autoComplete="off"
                placeholder="report-worker"
                {...text("name")}
              />
            </Field>
            <Field
              error={shown("command")}
              hint="Quotation marks group words. Variables and * are not expanded."
              label="Command"
            >
              <TextArea
                code
                placeholder="/usr/bin/python3 /srv/worker.py --verbose"
                rows={3}
                {...text("command")}
              />
            </Field>
            <Field
              error={shown("directory")}
              label="Folder to start in"
              optional
            >
              <TextInput
                autoComplete="off"
                code
                placeholder="/srv"
                {...text("directory")}
              />
            </Field>
            <Field
              error={shown("environment")}
              hint="One NAME=value per line."
              label="Environment"
              optional
            >
              <TextArea code rows={3} {...text("environment")} />
            </Field>
          </div>
          <div>
            <FormPart title="When it ends">
              <div className="formGrid">
                <Field label="Start it again">
                  <Select
                    onChange={(event) =>
                      change(
                        "restart",
                        event.target.value as StartProcessForm["restart"],
                      )
                    }
                    options={[
                      { label: "Never", value: "never" },
                      { label: "After a crash", value: "on_failure" },
                      { label: "Whenever it ends", value: "always" },
                    ]}
                    value={form.restart}
                  />
                </Field>
                <Field
                  error={shown("stopTimeoutSecs")}
                  help="After this time a stop ends it by force."
                  label="Time to shut down"
                >
                  <DurationInput
                    maxUnit="minutes"
                    onChange={(seconds) => change("stopTimeoutSecs", seconds)}
                    value={form.stopTimeoutSecs}
                  />
                </Field>
                {form.restart !== "never" && (
                  <>
                    <Field
                      error={shown("restartRetries")}
                      label="At most this many times"
                    >
                      <TextInput {...number("restartRetries")} />
                    </Field>
                    <Field
                      error={shown("restartDelaySecs")}
                      label="Wait before each restart"
                    >
                      <DurationInput
                        maxUnit="hours"
                        onChange={(seconds) =>
                          change("restartDelaySecs", seconds)
                        }
                        value={form.restartDelaySecs}
                      />
                    </Field>
                  </>
                )}
              </div>
            </FormPart>
            <FormPart title="Limits">
              <div className="formGrid">
                <Field error={shown("memoryMaxMib")} label="Memory" optional>
                  <TextInput unit="MiB" {...number("memoryMaxMib")} />
                </Field>
                <Field error={shown("processesMax")} label="Processes" optional>
                  <TextInput {...number("processesMax")} />
                </Field>
                <Field
                  error={shown("openFilesMax")}
                  label="Open files"
                  optional
                >
                  <TextInput {...number("openFilesMax")} />
                </Field>
                <Field
                  error={shown("cpuShares")}
                  help="Its share of the CPU when the server is busy. 1024 is normal, 512 is half of that."
                  label="CPU shares"
                  optional
                >
                  <TextInput {...number("cpuShares")} />
                </Field>
              </div>
              <Checkbox
                checked={form.noNewPrivileges}
                hint="Programs like sudo cannot raise its rights."
                label="Never gain more rights"
                onChange={(checked) => change("noNewPrivileges", checked)}
              />
            </FormPart>
          </div>
        </FormColumns>
        {limitsRefused && (
          <Notice
            title="The agent on this server cannot enforce limits"
            tone="warn"
          >
            <Checkbox
              checked={withoutLimits}
              label="Start it anyway. Limits that need root are not applied."
              onChange={setWithoutLimits}
            />
          </Notice>
        )}
      </form>
    </Sheet>
  );
}
