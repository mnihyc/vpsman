import { useId, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { saveBlob } from "../../saveBlob";
import type { HistoryRetentionPolicyRecord } from "../../types";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { useServers } from "../../console/navigation";
import { Dialog } from "../../ui/overlays";
import { getPreferredTimeZone } from "../../utils";
import { calendarDay } from "./activityLog";
import { EXPORT_ONLY, HISTORY_KINDS } from "./historyKinds";
import { exportRefusal } from "./RetentionSheet";

const SERVER_EXPORTS = new Set([
  "telemetry_samples",
  "telemetry_rollups",
  "telemetry_network_rates",
  "telemetry_ping_rollups",
  "traffic_counter_samples",
  "job_outputs",
  "backup_artifacts",
  "client_status_history",
  "gateway_sessions",
]);

type Exportable = {
  contains: string;
  label: string;
  /** The name the control plane expects in an export. */
  name: string;
  refusal: string | null;
};

/** Saves one or more kinds of history as a JSON file. */
export function ExportHistoryDialog({
  chosen,
  onClose,
  policies,
}: {
  /** Preselect the history types picked on the list. */
  chosen: readonly string[];
  onClose: () => void;
  policies: readonly HistoryRetentionPolicyRecord[];
}) {
  const { dashboard, agents } = useConsole();
  const { name: serverName } = useServers();
  const serverList = useId();
  const [limit, setLimit] = useState("1000");
  const [server, setServer] = useState("");
  const [job, setJob] = useState("");
  const clientId = server.trim();
  const jobId = job.trim().toLowerCase();
  const invalidLimit =
    !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 1000;
  const invalidJob =
    jobId && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(jobId);
  const { operator } = dashboard;
  const policyOf = (domain: string | null) =>
    policies.find((policy) => policy.domain === domain);
  const options: Exportable[] = [
    ...HISTORY_KINDS.map((kind) => ({
      contains: kind.contains,
      label: kind.label,
      name: kind.exportName ?? kind.domain,
      refusal: exportRefusal(operator, kind, policyOf(kind.domain)),
    })),
    ...EXPORT_ONLY.map((kind) => ({
      contains: kind.contains,
      label: kind.label,
      name: kind.domain,
      refusal: exportRefusal(operator, kind, policyOf(kind.policy)),
    })),
  ];
  const [names, setNames] = useState<string[]>(() =>
    chosen.flatMap((domain) => {
      const item = HISTORY_KINDS.find((kind) => kind.domain === domain);
      const option = options.find(
        (entry) => entry.name === (item?.exportName ?? domain),
      );
      return option && !option.refusal ? [option.name] : [];
    }),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  function filterRefusal(name: string): string | null {
    if (clientId && !SERVER_EXPORTS.has(name))
      return "This kind applies to all servers.";
    if (jobId && name !== "job_outputs" && name !== "audit_logs")
      return "This kind cannot be filtered by job.";
    return null;
  }
  const available = options.filter(
    (option) => !option.refusal && !filterRefusal(option.name),
  );
  const incompatible = options.filter(
    (option) => names.includes(option.name) && !available.includes(option),
  );
  const all =
    available.length > 0 &&
    available.every((option) => names.includes(option.name));
  const problem = invalidLimit
    ? "Enter 1 to 1,000 entries."
    : invalidJob
      ? "Enter a job ID as a UUID."
      : incompatible.length
        ? "Remove incompatible history types or change the filters."
        : null;

  async function save() {
    if (busy || problem || !names.length) return;
    setBusy(true);
    setFailure(null);
    try {
      const record = await dashboard.loadHistoryExport(names.join(","), {
        limit: Number(limit),
        clientId,
        jobId,
      });
      if (
        (clientId && clientId !== record.client_id) ||
        (jobId && jobId !== record.job_id) ||
        names.length !== record.domains.length ||
        names.some((name) => !record.domains.includes(name))
      ) {
        throw new Error(
          "The control plane did not confirm the requested export scope. Refresh before trying again.",
        );
      }
      saveBlob(
        new Blob([JSON.stringify(record, null, 2)], {
          type: "application/json",
        }),
        `vpsman-history-${
          names.length === 1
            ? names[0]
            : calendarDay(new Date().toISOString(), getPreferredTimeZone())
        }.json`,
      );
      const atLimit = options
        .filter((option) => record.at_limit?.includes(option.name))
        .map((option) => option.label);
      toast({
        title: "Export saved",
        detail: atLimit.length
          ? `Reached the entry limit for ${atLimit.join(", ")}. Older records may exist.`
          : undefined,
      });
      onClose();
    } catch (reason) {
      setFailure(errorText(reason));
      setBusy(false);
    }
  }

  return (
    <Dialog
      closeDisabled={busy}
      description="The newest entries in one JSON file. Job output includes up to 200 entries. Other lists include up to 1,000."
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={
              problem ?? (names.length === 0 && "Choose at least one kind.")
            }
            onClick={() => void save()}
            variant="primary"
          >
            {names.length === 0
              ? "Export"
              : `Export ${names.length} ${names.length === 1 ? "kind" : "kinds"}`}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      size="lg"
      title="Export history"
    >
      <div className="stack">
        {failure && (
          <Notice title="Nothing was exported" tone="bad">
            {failure}
          </Notice>
        )}
        <Disclosure
          label="Limit and filters"
          needed={problem}
          summary={[
            limit + " per list",
            clientId || "All servers",
            jobId && "One job",
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <div className="stack">
            <Field
              label="Entries per list"
              error={invalidLimit ? "Enter 1 to 1,000 entries." : null}
            >
              <TextInput
                value={limit}
                disabled={busy}
                inputMode="numeric"
                onChange={(event) => setLimit(event.target.value)}
              />
            </Field>
            <Field
              label="Server ID"
              optional
              hint="Choose a server or enter an exact ID for a server no longer listed."
            >
              <TextInput
                value={server}
                disabled={busy}
                autoComplete="off"
                list={serverList}
                onChange={(event) => setServer(event.target.value)}
              />
            </Field>
            <datalist id={serverList}>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {serverName(agent.id)}
                </option>
              ))}
            </datalist>
            <Field
              label="Job ID"
              optional
              hint="Applies to job output and activity. To include a server filter, choose job output only."
              error={invalidJob ? "Enter a job ID as a UUID." : null}
            >
              <TextInput
                value={job}
                disabled={busy}
                autoComplete="off"
                onChange={(event) => setJob(event.target.value)}
              />
            </Field>
          </div>
        </Disclosure>
        {!!incompatible.length && (
          <Notice
            tone="warn"
            action={
              <Button
                disabled={busy}
                size="sm"
                onClick={() =>
                  setNames(
                    names.filter((name) =>
                      available.some((option) => option.name === name),
                    ),
                  )
                }
              >
                Remove these kinds
              </Button>
            }
          >
            Cannot export with this selection ·{" "}
            {incompatible.map((option) => option.label).join(", ")}
          </Notice>
        )}
        <fieldset className="actKinds" disabled={busy}>
          <legend className="srOnly">Kinds of history</legend>
          {options.map((option) => (
            <Checkbox
              checked={names.includes(option.name)}
              disabled={
                !names.includes(option.name) && !available.includes(option)
              }
              hint={
                option.refusal ?? filterRefusal(option.name) ?? option.contains
              }
              key={option.name}
              label={option.label}
              onChange={(checked) =>
                setNames(
                  options
                    .map(({ name }) => name)
                    .filter((name) =>
                      name === option.name ? checked : names.includes(name),
                    ),
                )
              }
            />
          ))}
        </fieldset>
        <div className="btnRow">
          <Button
            disabled={busy || !available.length}
            onClick={() =>
              setNames(all ? [] : available.map((option) => option.name))
            }
            size="sm"
            variant="quiet"
          >
            {all ? "Clear all" : "Select all"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
