import { Download, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import type { HistoryRetentionPolicyRecord } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions } from "../../ui/page";
import { useRouteItem } from "../access/useRouteItem";
import {
  CleanupDialog,
  CleanupNotice,
  type UnfinishedCleanup,
} from "./CleanupDialog";
import { ExportHistoryDialog } from "./ExportHistoryDialog";
import {
  HISTORY_KINDS,
  historyKind,
  keptFor,
  type HistoryKind,
} from "./historyKinds";
import { cleanupRefusal, exportRefusal, RetentionSheet } from "./RetentionSheet";
import "../../ui/pages/activity.css";

type HistoryRow = { kind: HistoryKind; policy: HistoryRetentionPolicyRecord };

/** How long each kind of history is kept, with cleanup and export. */
export function RetentionPage() {
  const { dashboard } = useConsole();
  const {
    auditError,
    auditLoading,
    historyRetentionPolicies: policies,
    loadRetentionPolicies,
    operator,
  } = dashboard;
  const item = useRouteItem("Audit", "retention_export", null);
  const [cleaning, setCleaning] = useState<HistoryRow | null>(null);
  const [exporting, setExporting] = useState<{ chosen: string | null } | null>(
    null,
  );
  const [unfinished, setUnfinished] = useState<UnfinishedCleanup | null>(null);
  const rows = useMemo(() => {
    const known = HISTORY_KINDS.map((kind) => kind.domain);
    return policies
      .map((policy) => ({ kind: historyKind(policy.domain), policy }))
      .sort(
        (left, right) =>
          known.indexOf(left.kind.domain) - known.indexOf(right.kind.domain),
      );
  }, [policies]);
  const open = rows.find(({ policy }) => policy.domain === item.id);
  const refresh = () => void loadRetentionPolicies();

  const rowActions: ConsoleDataGridAction<HistoryRow>[] = [
    { label: "Open", onSelect: ([row]) => item.open(row.policy.domain) },
    {
      description: ([row]) =>
        cleanupRefusal(operator, row.kind, row.policy) ?? "",
      disabled: ([row]) =>
        cleanupRefusal(operator, row.kind, row.policy) !== null,
      hidden: ([row]) => row.kind.removal !== "manual",
      label: "Clean up now…",
      onSelect: ([row]) => setCleaning(row),
    },
    {
      description: ([row]) =>
        exportRefusal(operator, row.kind, row.policy) ?? "",
      disabled: ([row]) =>
        exportRefusal(operator, row.kind, row.policy) !== null,
      label: "Export…",
      onSelect: ([row]) => setExporting({ chosen: row.policy.domain }),
    },
  ];

  return (
    <>
      <PageActions>
        <IconButton
          busy={auditLoading}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        <Button
          disabledReason={policies.length === 0 && "Not loaded yet."}
          icon={Download}
          onClick={() => setExporting({ chosen: null })}
        >
          Export history
        </Button>
      </PageActions>
      <div className="actNotices">
        <LoadProblem
          error={auditError}
          busy={auditLoading}
          onRetry={refresh}
        />
        {unfinished && (
          <div className="pageNotice">
            <CleanupNotice
              cleanup={unfinished}
              onDismiss={() => setUnfinished(null)}
            />
          </div>
        )}
      </div>
      <ConsoleDataGrid
        columns={COLUMNS}
        empty={auditLoading ? undefined : <NotLoaded />}
        fill
        getRowId={(row) => row.policy.domain}
        groupBy={groupByRemoval}
        itemLabel="kinds of history"
        loading={auditLoading}
        onOpenRow={(row) => item.open(row.policy.domain)}
        rowActions={rowActions}
        rowHref={(row) => item.href(row.policy.domain)}
        rows={rows}
        searchable={false}
        storageKey="vpsman.grid.settings.retention"
        title="Retention"
      />
      {open && (
        <RetentionSheet
          key={open.policy.domain}
          kind={open.kind}
          onCleanUp={() => setCleaning(open)}
          onClose={item.close}
          onExport={() => setExporting({ chosen: open.policy.domain })}
          policy={open.policy}
        />
      )}
      {item.id && !open && policies.length > 0 && (
        <Sheet onClose={item.close} open title="Retention">
          <Empty title="There is no such history">The link is wrong.</Empty>
        </Sheet>
      )}
      {cleaning && (
        <CleanupDialog
          kind={cleaning.kind}
          onClose={() => setCleaning(null)}
          onUnfinished={(cleanup) => {
            // What is left to read stands on the page, not behind a sheet.
            if (item.id) item.close();
            setUnfinished(cleanup);
          }}
          policy={
            rows.find((row) => row.policy.domain === cleaning.policy.domain)
              ?.policy ?? cleaning.policy
          }
        />
      )}
      {exporting && (
        <ExportHistoryDialog
          chosen={exporting.chosen}
          onClose={() => setExporting(null)}
          policies={policies}
        />
      )}
    </>
  );
}

function groupByRemoval({ kind }: HistoryRow) {
  return kind.removal === "manual"
    ? { id: "manual", label: "Deleted when you clean up", order: 0 }
    : { id: "automatic", label: "Deleted automatically", order: 1 };
}

const COLUMNS: ConsoleDataGridColumn<HistoryRow>[] = [
  {
    cell: (row) => row.kind.label,
    header: "History",
    id: "history",
    sortValue: (row) => row.kind.label,
    width: "fit",
  },
  {
    cell: (row) => keptFor(row.policy.retention_days),
    header: "Kept for",
    id: "kept",
    mobileState: true,
    sortValue: (row) => row.policy.retention_days,
    width: "fit",
  },
  {
    cell: (row) => <span className="muted">{row.kind.contains}</span>,
    header: "Contains",
    id: "contains",
    width: "grow",
  },
  {
    cell: (row) => {
      const notes = [
        !row.policy.enabled && "Cleanup turned off",
        !row.policy.export_enabled && "Export not allowed",
        row.kind.domain === "job_outputs" &&
          row.policy.metadata_only &&
          "Stored files are kept",
      ].filter(Boolean);
      return notes.length > 0 ? (
        <span className="muted">{notes.join(", ")}</span>
      ) : null;
    },
    header: "Notes",
    id: "notes",
    width: "fit",
  },
];
