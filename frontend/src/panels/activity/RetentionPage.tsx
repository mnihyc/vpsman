import { Download, Eraser, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { useTableMemory } from "../../listMemory";
import type { HistoryRetentionPolicyRecord } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Empty, Status } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions } from "../../ui/page";
import { CleanupHistory } from "./CleanupHistory";
import { hasPermission } from "../access/permissions";
import { useRouteItem } from "../access/useRouteItem";
import {
  CleanupDialog,
  CleanupNotice,
  type CleanupResult,
} from "./CleanupDialog";
import { ExportHistoryDialog } from "./ExportHistoryDialog";
import {
  HISTORY_KINDS,
  historyKind,
  keptFor,
  type HistoryKind,
} from "./historyKinds";
import {
  cleanupRefusal,
  exportRefusal,
  RetentionSheet,
} from "./RetentionSheet";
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
  const { onSelectedIdsChange, selectedIds } = useTableMemory("retention");
  const [history, setHistory] = useState(false);
  const [cleaning, setCleaning] = useState<{
    targets: HistoryRow[];
    omitted: string[];
  } | null>(null);
  const [exporting, setExporting] = useState<string[] | null>(null);
  const [unfinished, setUnfinished] = useState<CleanupResult[]>([]);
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

  function forget(domain: string) {
    setUnfinished((previous) =>
      previous.filter((item) => item.kind.domain !== domain),
    );
  }
  const cleanable = (row: HistoryRow) =>
    row.kind.removal === "manual" &&
    !cleanupRefusal(operator, row.kind, row.policy);
  function review(chosen: HistoryRow[]) {
    const targets = chosen.filter(cleanable);
    if (!targets.length) return;
    const omitted = chosen
      .filter((row) => !cleanable(row))
      .map((row) => row.kind.label);
    setCleaning({ targets, omitted });
  }
  const batchActions: ConsoleDataGridAction<HistoryRow>[] = [
    {
      label: "Export selected",
      sameAs: "Export",
      disabled: (chosen) =>
        !chosen.some((row) => !exportRefusal(operator, row.kind, row.policy)),
      description: () => "Choose at least one history you can export.",
      onSelect: (chosen) => setExporting(chosen.map((row) => row.kind.domain)),
    },
    {
      label: "Clean up selected",
      sameAs: "Clean up now",
      hidden: (chosen) => !chosen.some((row) => row.kind.removal === "manual"),
      disabled: (chosen) => !chosen.some(cleanable),
      description: () =>
        "Choose at least one history with manual cleanup enabled.",
      onSelect: review,
    },
  ];
  const rowActions: ConsoleDataGridAction<HistoryRow>[] = [
    { label: "Open", onSelect: ([row]) => item.open(row.policy.domain) },
    {
      description: ([row]) =>
        cleanupRefusal(operator, row.kind, row.policy) ?? "",
      disabled: ([row]) =>
        cleanupRefusal(operator, row.kind, row.policy) !== null,
      hidden: ([row]) => row.kind.removal !== "manual",
      label: "Clean up now",
      onSelect: ([row]) => review([row]),
      quick: Eraser,
    },
    {
      description: ([row]) =>
        exportRefusal(operator, row.kind, row.policy) ?? "",
      disabled: ([row]) =>
        exportRefusal(operator, row.kind, row.policy) !== null,
      label: "Export",
      onSelect: ([row]) => setExporting([row.policy.domain]),
      quick: Download,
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
        {hasPermission(operator?.scopes ?? [], "audit:read") && (
          <Button onClick={() => setHistory(true)}>Earlier clean-ups</Button>
        )}
        <Button
          disabledReason={policies.length === 0 && "Not loaded yet."}
          icon={Download}
          iconOnPhone
          onClick={() => setExporting([])}
        >
          Export history
        </Button>
      </PageActions>
      <div className="actNotices">
        <LoadProblem error={auditError} busy={auditLoading} onRetry={refresh} />
        {unfinished.map((cleanup) => (
          <div className="pageNotice" key={cleanup.kind.domain}>
            <CleanupNotice
              cleanup={cleanup}
              onDismiss={() => forget(cleanup.kind.domain)}
              onContinue={() => {
                const current = rows.find(
                  (row) => row.kind.domain === cleanup.kind.domain,
                );
                if (
                  !current ||
                  cleanupRefusal(operator, current.kind, current.policy)
                )
                  item.open(cleanup.kind.domain);
                else review([current]);
              }}
            />
          </div>
        ))}
      </div>
      <ConsoleDataGrid
        actions={batchActions}
        columns={COLUMNS}
        empty={auditLoading ? undefined : <NotLoaded />}
        fill
        getRowId={(row) => row.policy.domain}
        groupBy={groupByRemoval}
        itemLabel="kinds of history"
        loading={auditLoading}
        onOpenRow={(row) => item.open(row.policy.domain)}
        onSelectedIdsChange={onSelectedIdsChange}
        rowActions={rowActions}
        rowHref={(row) => item.href(row.policy.domain)}
        rows={rows}
        searchable={false}
        selectedIds={selectedIds}
        storageKey="vpsman.grid.settings.retention"
        title="Retention"
      />
      {open && (
        <RetentionSheet
          key={open.policy.domain}
          kind={open.kind}
          onCleanUp={() => review([open])}
          onClose={item.close}
          onExport={() => setExporting([open.policy.domain])}
          policy={open.policy}
        />
      )}
      {item.id && !open && policies.length > 0 && (
        <Sheet onClose={item.close} open title="Retention">
          <Empty title="There is no such history">The link is wrong.</Empty>
        </Sheet>
      )}
      {history && (
        <CleanupHistory
          targets={rows}
          onClose={() => setHistory(false)}
          onCheck={(target) => {
            setHistory(false);
            review([target]);
          }}
        />
      )}
      {cleaning && (
        <CleanupDialog
          targets={cleaning.targets}
          onEmpty={forget}
          omitted={cleaning.omitted}
          onClose={() => setCleaning(null)}
          onResult={(cleanup) => {
            const { kind, policy, result } = cleanup;
            const remains =
              result.status === "partial_error" ||
              result.status === "disabled" ||
              result.matched_rows >= policy.prune_limit;
            if (remains && item.id) item.close();
            setUnfinished((previous) => [
              ...previous.filter((entry) => entry.kind.domain !== kind.domain),
              ...(remains ? [cleanup] : []),
            ]);
          }}
        />
      )}
      {exporting && (
        <ExportHistoryDialog
          chosen={exporting}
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
    cell: (row) => <strong>{keptFor(row.policy.retention_days)}</strong>,
    header: "Kept for",
    id: "kept",
    mobileState: true,
    sortValue: (row) => row.policy.retention_days,
    width: "fit",
  },
  {
    cell: (row) => row.kind.contains,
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
        <Status tone="warn">{notes.join(", ")}</Status>
      ) : null;
    },
    header: "Notes",
    id: "notes",
    width: "fit",
  },
];
