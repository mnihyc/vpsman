import { useMemo, useState, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { useTableMemory } from "../../listMemory";
import { errorText } from "../../errorText";
import {
  durationText,
  targetDetail,
  targetStatusLook,
  type StateLook,
} from "../../jobLabels";
import { outputStreams } from "../../jobOutput";
import { NO_OUTPUT } from "../../jobResults";
import type {
  JobOutputRecord,
  JobOutputComparisonRecord,
  JobTargetRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import { Notice, Status, Time } from "../../ui/display";
import { secondsTaken } from "./targetFacts";

type Row = {
  target: JobTargetRecord;
  server: string;
  look: StateLook;
  reason: string;
  group: number | null;
  digest: string;
  output: string;
};

/** One line per server. The other view reads a single server; only an explicit
 * request here loads inline output across the whole job. Large stored files
 * stay separate. */
export function ResultTable({
  children,
  jobId,
  targets,
  comparison,
  onOpen,
}: {
  /** Controls beside the search. */
  children: ReactNode;
  jobId: string;
  targets: JobTargetRecord[];
  comparison: JobOutputComparisonRecord | null;
  onOpen: (id: string) => void;
}) {
  const {
    dashboard,
    permissions: { readJobDetails },
  } = useConsole();
  const { name } = useServers();
  const table = useTableMemory(`job:${jobId}`);
  const [output, setOutput] = useState<Map<string, string> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setLoading(true);
    setError(null);
    try {
      const byServer = new Map<string, JobOutputRecord[]>();
      for (const row of await dashboard.loadJobOutputs(jobId)) {
        const rows = byServer.get(row.client_id) ?? [];
        rows.push(row);
        byServer.set(row.client_id, rows);
      }
      const text = new Map<string, string>();
      for (const [id, rows] of byServer) {
        text.set(
          id,
          outputStreams(rows)
            .map((stream) =>
              [stream.label, stream.text, stream.note]
                .filter(Boolean)
                .join("\n"),
            )
            .join("\n\n"),
        );
      }
      setOutput(text);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setLoading(false);
    }
  }
  const rows = useMemo(() => {
    const groups = new Map<
      string,
      { group: number; digest: string; preview: string }
    >();
    comparison?.groups.forEach((g, index) => {
      for (const id of g.client_ids)
        groups.set(id, {
          group: index + 1,
          digest: g.output_digest_hex,
          preview: g.preview,
        });
    });
    return targets.map((target): Row => {
      const id = target.client_id;
      const group = groups.get(id);
      return {
        target,
        server: name(id),
        look: targetStatusLook(target.status),
        reason: targetDetail(target) ?? target.message ?? "",
        group: group?.group ?? null,
        digest: group?.digest ?? "",
        output:
          output?.get(id) ||
          (group && group.preview !== NO_OUTPUT ? group.preview : ""),
      };
    });
  }, [targets, comparison, name, output]);
  return (
    <>
      {error && (
        <div className="pageNotice">
          <Notice onDismiss={() => setError(null)} tone="bad">
            {error}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        {...table}
        columns={readJobDetails ? COLUMNS : STATUS_COLUMNS}
        rows={rows}
        fill
        getRowId={(row) => row.target.client_id}
        title="Job results"
        itemLabel="servers"
        storageKey="vpsman.jobs.results"
        defaultSorting={[
          { id: readJobDetails ? "group" : "server", desc: false },
        ]}
        defaultColumnVisibility={{ digest: false }}
        onOpenRow={(row) => onOpen(row.target.client_id)}
        searchPlaceholder={
          readJobDetails
            ? "Server, status, exit code, reason or output"
            : "Server, status, exit code or reason"
        }
        toolbarActions={
          <>
            {children}
            {readJobDetails && (
              <Button busy={loading} onClick={() => void load()}>
                {output ? "Refresh output" : "Load all output"}
              </Button>
            )}
          </>
        }
      />
    </>
  );
}

const COLUMNS: ConsoleDataGridColumn<Row>[] = [
  {
    id: "server",
    header: "Server",
    width: "fit",
    cell: (r) => r.server,
    searchValue: (r) => r.server + " " + r.target.client_id,
  },
  {
    id: "group",
    header: "Group",
    width: "fit",
    cell: (r) => r.group ?? "–",
    sortValue: (r) => r.group ?? 0,
  },
  {
    id: "status",
    header: "Status",
    width: "fit",
    mobileState: true,
    cell: (r) => (
      <Status pulse={r.look.active} tone={r.look.tone}>
        {r.look.label}
      </Status>
    ),
    searchValue: (r) => r.look.label + " " + r.target.status,
  },
  {
    id: "exit",
    header: "Exit",
    width: "fit",
    cell: (r) => r.target.exit_code ?? "–",
    sortValue: (r) => r.target.exit_code ?? -1,
    searchValue: (r) => r.target.exit_code ?? "",
  },
  {
    id: "reason",
    header: "Reason",
    width: "grow",
    cell: (r) => r.reason,
    searchValue: (r) => r.reason + " " + (r.target.message ?? ""),
  },
  {
    id: "output",
    header: "Output",
    width: "grow",
    size: 340,
    cell: (r) => <code className="jobTableOutput">{r.output}</code>,
    searchValue: (r) => r.output,
  },
  {
    id: "took",
    header: "Took",
    width: "fit",
    align: "end",
    hideBelow: 900,
    cell: (r) => {
      const seconds = secondsTaken(r.target);
      return seconds === null ? "–" : durationText(seconds);
    },
    sortValue: (r) => secondsTaken(r.target) ?? -1,
  },
  {
    id: "finished",
    header: "Finished",
    width: "fit",
    cell: (r) => <Time empty="–" value={r.target.completed_at} />,
    sortValue: (r) => r.target.completed_at ?? "",
    searchValue: (r) => r.target.completed_at ?? "",
  },
  {
    id: "digest",
    header: "Output hash",
    width: "grow",
    cell: (r) => <code>{r.digest}</code>,
    searchValue: (r) => r.digest,
  },
];

const STATUS_COLUMNS = COLUMNS.filter(
  ({ id }) => !["group", "output", "digest"].includes(id),
);
