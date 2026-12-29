import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { targetDetail, targetStatusLook } from "../../jobLabels";
import { outputStreams } from "../../jobOutput";
import type {
  JobOutputRecord,
  JobOutputComparisonRecord,
  JobTargetRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import { Notice, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";

type Row = {
  target: JobTargetRecord;
  server: string;
  result: string;
  reason: string;
  group: number | null;
  digest: string;
  output: string;
};

/** The ordinary view reads a single server. Only an explicit request here
 * loads inline output across the whole job. Large stored files stay separate. */
export function ResultTable({
  jobId,
  targets,
  comparison,
  onClose,
  onOpen,
}: {
  jobId: string;
  targets: JobTargetRecord[];
  comparison: JobOutputComparisonRecord | null;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const {
    dashboard,
    permissions: { readJobDetails },
  } = useConsole();
  const { name } = useServers();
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
        result: targetStatusLook(target.status).label,
        reason: targetDetail(target) ?? target.message ?? "",
        group: group?.group ?? null,
        digest: group?.digest ?? "",
        output: output?.get(id) || group?.preview || "",
      };
    });
  }, [targets, comparison, name, output]);
  return (
    <Sheet
      open
      size="xl"
      title="Results by server"
      onClose={onClose}
      description={
        !readJobDetails
          ? "Server status, exit codes and completion times."
          : output
            ? "Inline output at the time of loading. Choose a server for its files and full details."
            : "Output previews. Open any server for its full result."
      }
      actions={
        readJobDetails && (
          <Button busy={loading} onClick={() => void load()}>
            {output ? "Refresh output" : "Load all inline output"}
          </Button>
        )
      }
    >
      {error && <Notice tone="bad">{error}</Notice>}
      <ConsoleDataGrid
        columns={readJobDetails ? COLUMNS : STATUS_COLUMNS}
        rows={rows}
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
      />
    </Sheet>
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
    cell: (r) => r.result,
    searchValue: (r) => r.result + " " + r.target.status,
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
