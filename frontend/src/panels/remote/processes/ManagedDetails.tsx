import { useCallback, useRef } from "react";
import { ApiResponseError } from "../../../api";
import type { OutputView } from "../../../components/OutputViewer";
import { useConsole } from "../../../console/ConsoleContext";
import { JobLink, ServerLink } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { ProcessSupervisorInventoryRecord } from "../../../types";
import { Button } from "../../../ui/controls";
import { Facts, Status, Time } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { useServerAccess } from "../access";
import { LogPanel } from "../logs/LogPanel";
import { runServerJob, ServerJobAbandoned } from "../serverJob";
import { counted } from "../text";
import {
  canStop,
  limitsText,
  managedStateLook,
  managedStateNote,
  plausibleTime,
  processTiming,
} from "./managedProcesses";

const KIB = 1024;
const LOG_SIZES = [64, 256, 512].map((size) => ({
  label: `Last ${size} KB`,
  value: size * KIB,
}));

/** One managed process: what it is doing, restart and stop, and its log. */
export function ManagedDetails({
  onRestart,
  onStop,
  row,
  running,
}: {
  onRestart: () => void;
  onStop: () => void;
  row: ProcessSupervisorInventoryRecord;
  running: boolean;
}) {
  const { dashboard, privilege } = useConsole();
  const access = useServerAccess(row.client_id);
  const formatBytes = useByteCountFormatter();
  const look = managedStateLook(row);
  const timing = processTiming(row);
  const lastExit = plausibleTime(row.last_exit_unix, row.observed_at);
  const lastRestart = plausibleTime(row.last_restart_unix, row.observed_at);
  const { client_id: clientId, name } = row;
  const latest = useRef({ dashboard, ensure: privilege.ensure });
  latest.current = { dashboard, ensure: privilege.ensure };

  const loadLog = useCallback(
    async (maxBytes: number, signal: AbortSignal): Promise<OutputView[]> => {
      const material = await latest.current.ensure(`to read the log of ${name}`);
      if (!material) throw new ServerJobAbandoned();
      const { job } = await runServerJob(
        latest.current.dashboard,
        {
          clientId,
          confirmed: false,
          maxTimeoutSecs: 30,
          operation: { type: "process_logs", name, max_bytes: maxBytes },
          privilegeMaterial: material,
        },
        { signal },
      );
      // The job's own output list cuts long parts; the streams are complete.
      const read = async (stream: "stderr" | "stdout") => {
        try {
          const blob = await latest.current.dashboard.downloadJobOutputStream(
            job.job_id,
            clientId,
            stream,
          );
          return await blob.text();
        } catch (error) {
          if (error instanceof ApiResponseError && error.status === 404) {
            return "";
          }
          throw error;
        }
      };
      const [output, errors] = await Promise.all([
        read("stdout"),
        read("stderr"),
      ]);
      return [
        { id: "stdout", label: "Output", text: output },
        { id: "stderr", label: "Errors", text: errors },
      ];
    },
    [clientId, name],
  );

  return (
    <div className="remDetails">
      <div className="btnRow">
        <Button
          disabled={running}
          disabledReason={access.blocked}
          onClick={onRestart}
        >
          Restart
        </Button>
        {canStop(row) && (
          <Button
            disabled={running}
            disabledReason={access.blocked}
            onClick={onStop}
            variant="quiet-danger"
          >
            Stop
          </Button>
        )}
      </div>
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          {
            label: "State",
            value: (
              <>
                <Status pulse={look.active} tone={look.tone}>
                  {look.label}
                </Status>{" "}
                <span className="muted">{managedStateNote(row)}</span>
              </>
            ),
          },
          timing.startedAt !== null && {
            label: "Started",
            value: <Time value={timing.startedAt} />,
          },
          row.pid !== null && {
            label: "PID",
            value: <span className="num">{row.pid}</span>,
          },
          row.cgroup_memory_current_bytes !== null && {
            label: "Memory",
            value: formatBytes(row.cgroup_memory_current_bytes),
          },
          {
            label: "Automatic restarts",
            value: (
              <>
                {row.restart_attempts ?? 0}
                {lastRestart && (
                  <span className="muted">
                    , the last <Time value={lastRestart} />
                  </span>
                )}
              </>
            ),
          },
          row.last_exit_code !== null && {
            label: "Last exit",
            value: (
              <>
                Code {row.last_exit_code}
                {lastExit && (
                  <span className="muted">
                    , <Time value={lastExit} />
                  </span>
                )}
              </>
            ),
          },
        ]}
      />
      <Disclosure label="Technical details">
        <Facts
          items={[
            { label: "Limits", value: limitsText(row.limit_effectiveness_status) },
            row.cgroup_process_count !== null && {
              label: "Processes in its group",
              value: counted(row.cgroup_process_count, "process", "processes"),
            },
            row.cgroup_cpu_weight !== null && {
              label: "CPU weight",
              value: row.cgroup_cpu_weight,
            },
            Boolean(row.stdout_log) && {
              label: "Output file",
              value: <code>{row.stdout_log}</code>,
            },
            Boolean(row.stderr_log) && {
              label: "Error file",
              value: <code>{row.stderr_log}</code>,
            },
            { label: "Reported", value: <Time value={row.observed_at} /> },
            {
              label: "Reported by",
              value: <JobLink id={row.source_job_id} />,
            },
          ]}
        />
      </Disclosure>
      <LogPanel
        automatic={privilege.material !== null}
        blocked={access.blocked}
        clientId={clientId}
        emptyText="This process has not written anything"
        label={`Log of ${name}`}
        load={loadLog}
        sizes={LOG_SIZES}
      />
    </div>
  );
}
