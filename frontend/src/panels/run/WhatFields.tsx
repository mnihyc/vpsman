import { useConsole } from "../../console/ConsoleContext";
import { useEffect, useMemo } from "react";
import { focusTextOnOpen } from "../../ui/focusReturn";
import { DEFAULT_UPDATE_VERSION_URL } from "../../jobDispatchPreset";
import { LoadProblem } from "../../components/LoadProblem";
import { ShellScriptField } from "../../components/ShellScriptField";
import { shellSyntaxIn } from "../../shellScript";
import { Arguments } from "../../components/Arguments";
import { parseCommandArgv } from "../../privilege";
import {
  Button,
  Checkbox,
  Field,
  Select,
  TextArea,
  TextInput,
} from "../../ui/controls";
import { type ProcessAction, type RunForm, type RunProblems } from "./runForm";

type FieldsProps = {
  form: RunForm;
  onChange: (form: RunForm) => void;
  /** Only passed once the person tried to run it. */
  problems: RunProblems;
  /** Whether this is where one starts on the page. */
  startsHere?: boolean;
};

/** The fields of the chosen kind, most jobs needing one or two. */
export function WhatFields(props: FieldsProps) {
  switch (props.form.kind) {
    case "command":
      return <CommandFields {...props} />;
    case "script":
      return (
        <ShellScriptField
          autoFocus={
            props.startsHere && !props.form.script && focusTextOnOpen()
          }
          error={props.problems.script}
          onChange={(script) => props.onChange({ ...props.form, script })}
          value={props.form.script}
        />
      );
    case "read-file":
      return <ReadFileFields {...props} />;
    case "backup":
      return <BackupFields {...props} />;
    case "processes":
      return (
        <NumberField
          hint="Those that use the most memory come first. 512 at most."
          label="How many"
          max={512}
          min={1}
          onChange={(processLimit) =>
            props.onChange({ ...props.form, processLimit })
          }
          value={props.form.processLimit}
        />
      );
    case "users":
      return (
        <p className="runNote">
          Lists who is logged in on each server, and from where.
        </p>
      );
    case "managed-process":
      return <ProcessFields {...props} />;
    case "agent-check":
      return <AgentCheckFields {...props} />;
    case "agent-install":
      return <AgentInstallFields {...props} />;
    case "agent-switch":
      return <AgentSwitchFields {...props} />;
    case "agent-roll-back":
      return <AgentRollBackFields {...props} />;
    case "vnstat":
      return <VnstatFields {...props} />;
  }
}

function CommandFields({ form, onChange, problems, startsHere }: FieldsProps) {
  const { text } = form.command;
  const argv = useMemo(() => {
    try {
      return parseCommandArgv(text);
    } catch {
      return [];
    }
  }, [text]);
  const shellSyntax = shellSyntaxIn(text);
  return (
    <>
      <Field error={problems.command} label="Command">
        <TextArea
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          autoFocus={startsHere && !text && focusTextOnOpen()}
          className="runCommand"
          code
          onChange={(event) =>
            onChange({
              ...form,
              command: { ...form.command, text: event.target.value },
            })
          }
          placeholder="uptime"
          rows={2}
          value={text}
        />
      </Field>
      {argv.length > 0 && <Arguments argv={argv} />}
      <Checkbox
        checked={form.command.terminal}
        hint="For programs that do not work without one. Output and errors then arrive as one text."
        label="Give the command a terminal"
        onChange={(terminal) =>
          onChange({ ...form, command: { ...form.command, terminal } })
        }
      />
      {shellSyntax && (
        <div className="runHint">
          <p className="runNote">
            <code>{shellSyntax}</code> has no special meaning here, because the
            command runs without a shell.
          </p>
          <Button
            onClick={() => onChange({ ...form, kind: "script", script: text })}
            size="sm"
          >
            Run it as a script
          </Button>
        </div>
      )}
    </>
  );
}

function ReadFileFields({ form, onChange, problems }: FieldsProps) {
  const { file } = form;
  return (
    <>
      <Field
        error={problems.path}
        hint="Collects the file from every chosen server, up to 64 MB each."
        label="File"
      >
        <TextInput
          code
          onChange={(event) =>
            onChange({ ...form, file: { ...file, path: event.target.value } })
          }
          placeholder="/etc/hostname"
          value={file.path}
        />
      </Field>
      <Checkbox
        checked={file.followLinks}
        label="Follow symbolic links"
        onChange={(followLinks) =>
          onChange({ ...form, file: { ...file, followLinks } })
        }
      />
    </>
  );
}

function BackupFields({ form, onChange, problems }: FieldsProps) {
  const { backup } = form;
  const change = (part: Partial<RunForm["backup"]>) =>
    onChange({ ...form, backup: { ...backup, ...part } });
  return (
    <>
      <Field
        error={problems.backupPaths}
        hint="One path per line. The files are kept in Backups."
        label="Files and folders"
      >
        <TextArea
          code
          onChange={(event) => change({ paths: event.target.value })}
          placeholder={"/etc/nginx\n/etc/network/interfaces"}
          rows={5}
          value={backup.paths}
        />
      </Field>
      <div className="runChecks">
        <Checkbox
          checked={backup.agentSettings}
          label="Include the agent settings"
          onChange={(agentSettings) => change({ agentSettings })}
        />
        <Checkbox
          checked={backup.skipMissing}
          hint="Otherwise a server without one of them fails"
          label="Skip paths that do not exist"
          onChange={(skipMissing) => change({ skipMissing })}
        />
        <Checkbox
          checked={backup.followLinks}
          label="Follow symbolic links"
          onChange={(followLinks) => change({ followLinks })}
        />
      </div>
    </>
  );
}

const PROCESS_ACTIONS: ReadonlyArray<{ label: string; value: ProcessAction }> =
  [
    { label: "Read its state", value: "status" },
    { label: "Start", value: "start" },
    { label: "Stop", value: "stop" },
    { label: "Restart", value: "restart" },
    { label: "Read its log", value: "logs" },
  ];

function ProcessFields({ form, onChange, problems }: FieldsProps) {
  const { process } = form;
  const change = (part: Partial<RunForm["process"]>) =>
    onChange({ ...form, process: { ...process, ...part } });
  const kept = Object.keys(process.policy).length > 0;
  return (
    <>
      <div className="formGrid">
        <Field label="Action">
          <Select
            onChange={(event) =>
              change({ action: event.target.value as ProcessAction })
            }
            options={PROCESS_ACTIONS}
            value={process.action}
          />
        </Field>
        <Field
          error={problems.processName}
          hint={
            process.action === "status" ? "Empty for all of them" : undefined
          }
          label="Process name"
        >
          <TextInput
            code
            onChange={(event) => change({ name: event.target.value })}
            placeholder="edge-worker"
            value={process.name}
          />
        </Field>
      </div>
      {process.action === "start" && (
        <>
          <Field error={problems.processCommand} label="Command">
            <TextArea
              code
              onChange={(event) => change({ command: event.target.value })}
              placeholder="/usr/bin/python3 -m http.server 8080"
              rows={2}
              value={process.command}
            />
          </Field>
          <Field label="Directory" optional>
            <TextInput
              code
              onChange={(event) => change({ directory: event.target.value })}
              placeholder="/opt/app"
              value={process.directory}
            />
          </Field>
          <Field
            error={problems.environment}
            hint="One NAME=value per line"
            label="Environment"
            optional
          >
            <TextArea
              code
              onChange={(event) => change({ environment: event.target.value })}
              rows={3}
              value={process.environment}
            />
          </Field>
          {kept && (
            <p className="runNote">
              The saved restart rules and limits stay as they are.
            </p>
          )}
        </>
      )}
      {process.action === "logs" && (
        <NumberField
          hint="From the end of the log. 524,288 at most."
          label="Bytes to read"
          max={524_288}
          min={1}
          onChange={(logBytes) => change({ logBytes })}
          value={process.logBytes}
        />
      )}
    </>
  );
}

function AgentCheckFields({ form, onChange, problems }: FieldsProps) {
  const { agentCheck } = form;
  const change = (part: Partial<RunForm["agentCheck"]>) =>
    onChange({ ...form, agentCheck: { ...agentCheck, ...part } });
  return (
    <>
      <p className="runNote">
        Each server checks for a newer build for its hardware. Servers already
        up to date keep their running agent.
      </p>
      <div className="runChecks">
        <Checkbox
          checked={agentCheck.activate}
          label="Switch to it when it is newer"
          onChange={(activate) =>
            change({ activate, ...(activate ? {} : { restart: false }) })
          }
        />
        <Checkbox
          checked={agentCheck.restart}
          disabled={!agentCheck.activate}
          hint="Interrupts jobs and terminals on that server"
          label="Restart the agent, so it is used at once"
          onChange={(restart) => change({ restart })}
        />
      </div>
      <Field
        error={problems.manifestUrl}
        hint={
          agentCheck.manifestUrl.trim()
            ? "Release manifest. Each agent selects its own architecture."
            : "Use the update address configured on each server."
        }
        label="Where to look"
      >
        <TextInput
          code
          inputMode="url"
          onChange={(event) => change({ manifestUrl: event.target.value })}
          placeholder="Configured on each server"
          value={agentCheck.manifestUrl}
        />
      </Field>
      <div className="runChecks">
        {agentCheck.manifestUrl.trim() !== DEFAULT_UPDATE_VERSION_URL && (
          <Button
            size="sm"
            onClick={() => change({ manifestUrl: DEFAULT_UPDATE_VERSION_URL })}
          >
            Use latest release
          </Button>
        )}
        {agentCheck.manifestUrl.trim() && (
          <Button size="sm" onClick={() => change({ manifestUrl: "" })}>
            Use server settings
          </Button>
        )}
      </div>
    </>
  );
}

function AgentInstallFields({ form, onChange, problems }: FieldsProps) {
  const { agentInstall } = form;
  const change = (part: Partial<RunForm["agentInstall"]>) =>
    onChange({ ...form, agentInstall: { ...agentInstall, ...part } });
  return (
    <>
      <p className="runNote">
        Downloads one build to every chosen server and keeps it beside the
        running agent. Switch to it in a second step.
      </p>
      <Field error={problems.url} label="Download from">
        <TextInput
          code
          inputMode="url"
          onChange={(event) => change({ url: event.target.value })}
          placeholder="https://updates.example/vpsman-agent"
          value={agentInstall.url}
        />
      </Field>
      <Sha256Field
        error={problems.sha256}
        onChange={(sha256) => change({ sha256 })}
        value={agentInstall.sha256}
      />
    </>
  );
}

function AgentSwitchFields({ form, onChange, problems }: FieldsProps) {
  const { agentSwitch } = form;
  const change = (part: Partial<RunForm["agentSwitch"]>) =>
    onChange({ ...form, agentSwitch: { ...agentSwitch, ...part } });
  return (
    <>
      <p className="runNote">
        Uses a build that is already on the servers. The current one is kept for
        a roll-back.
      </p>
      <Sha256Field
        error={problems.sha256}
        onChange={(sha256) => change({ sha256 })}
        value={agentSwitch.sha256}
      />
      <Checkbox
        checked={agentSwitch.restart}
        hint="Interrupts jobs and terminals on that server"
        label="Restart the agent, so it is used at once"
        onChange={(restart) => change({ restart })}
      />
    </>
  );
}

function AgentRollBackFields({ form, onChange, problems }: FieldsProps) {
  const { dashboard, permissions } = useConsole();
  const { loadAgentUpdateReleases } = dashboard;
  useEffect(() => {
    if (permissions.readReleases) void loadAgentUpdateReleases();
  }, [permissions.readReleases, loadAgentUpdateReleases]);
  const rollbacks = (
    permissions.readReleases ? dashboard.agentUpdateReleases : []
  ).flatMap((release) =>
    release.rollback_artifact_sha256_hex
      ? [
          {
            value: release.id,
            label:
              release.name + " " + release.version + " · " + release.channel,
            hash: release.rollback_artifact_sha256_hex,
          },
        ]
      : [],
  );
  const setHash = (sha256: string) =>
    onChange({ ...form, agentRollBack: { sha256 } });
  return (
    <>
      <p className="runNote">
        Puts the previous build back. The agent uses it after its next restart.
      </p>
      {permissions.readReleases && (
        <LoadProblem
          what="registered builds"
          available={dashboard.agentUpdateReleases.length > 0}
          error={dashboard.jobSourcesError(["agentUpdateReleases"])}
          onRetry={loadAgentUpdateReleases}
        />
      )}
      {rollbacks.length > 0 && (
        <Field label="Use the rollback file registered with">
          <Select
            value={
              rollbacks.find((item) => item.hash === form.agentRollBack.sha256)
                ?.value ?? ""
            }
            onChange={(event) =>
              setHash(
                rollbacks.find((item) => item.value === event.target.value)
                  ?.hash ?? "",
              )
            }
            options={[
              { value: "", label: "Enter a hash manually" },
              ...rollbacks,
            ]}
          />
        </Field>
      )}
      <Sha256Field
        error={problems.sha256}
        hint="Only roll back when the kept build is this one"
        onChange={setHash}
        optional={!dashboard.registeredUpdatesRequired}
        value={form.agentRollBack.sha256}
      />
    </>
  );
}

function VnstatFields({ form, onChange, problems }: FieldsProps) {
  const { vnstat } = form;
  const change = (part: Partial<RunForm["vnstat"]>) =>
    onChange({ ...form, vnstat: { ...vnstat, ...part } });
  return (
    <>
      <p className="runNote">
        Fills in older traffic from the vnStat history of each server. Live
        measurements stay as they are.
      </p>
      <Field
        error={problems.interfaces}
        hint="Names or the start of a name with *, separated by commas. Empty for all."
        label="Interfaces"
      >
        <TextInput
          code
          onChange={(event) => change({ interfaces: event.target.value })}
          placeholder="e*"
          value={vnstat.interfaces}
        />
      </Field>
      <Field
        error={problems.since}
        hint="From the start of that day, UTC"
        label="Since"
      >
        <TextInput
          onChange={(event) => change({ since: event.target.value })}
          type="date"
          value={vnstat.since}
        />
      </Field>
    </>
  );
}

function Sha256Field({
  error,
  hint,
  onChange,
  optional,
  value,
}: {
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
  optional?: boolean;
  value: string;
}) {
  return (
    <Field error={error} hint={hint} label="SHA-256" optional={optional}>
      <TextInput
        autoComplete="off"
        code
        onChange={(event) => onChange(event.target.value)}
        value={value}
      />
    </Field>
  );
}

/** A whole number. Empty while the person is typing, not silently zero. */
export function NumberField({
  help,
  hint,
  label,
  max,
  min,
  onChange,
  unit,
  value,
}: {
  help?: string;
  hint?: string;
  label: string;
  max: number;
  min: number;
  onChange: (value: number | null) => void;
  unit?: string;
  value: number | null;
}) {
  return (
    <Field help={help} hint={hint} label={label}>
      <TextInput
        inputMode="numeric"
        max={max}
        min={min}
        onChange={(event) =>
          onChange(
            event.target.value.trim() === ""
              ? null
              : Number(event.target.value),
          )
        }
        step={1}
        type="number"
        unit={unit}
        value={value ?? ""}
      />
    </Field>
  );
}
