import { useMemo } from "react";
import { ConsoleDataGrid } from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { useBackupRows } from "../../hooks/useBackupRows";
import { Segmented } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import { LoadProblem } from "../../components/LoadProblem";
import { historyColumns } from "./BackupHistoryPage";
import { PreparedRestores } from "./restore/PreparedRestores";
import { RecentRestores } from "./restore/RecentRestores";
import { RestoreSheet } from "./restore/RestoreSheet";

type View = "backups" | "prepared" | "recent";

/** Choose a backup to bring back, or look at earlier restores. */
export function RestorePage() {
  const { dashboard, scope } = useConsole();
  const { go, href, route } = useNavigation();
  const { name } = useServers();
  const { backupArtifacts, backups, restorePlans } = dashboard;
  const all = useBackupRows(backups, backupArtifacts);
  const rows = useMemo(() => {
    const servers = new Set(scope.agents.map((server) => server.id));
    return all.filter(
      (row) =>
        row.state.code === "ready" &&
        (!scope.active || servers.has(row.clientId)),
    );
  }, [all, scope.active, scope.agents]);
  const columns = useMemo(
    () => historyColumns(name).filter((column) => column.id !== "state"),
    [name],
  );
  // The two other views share the place in the address with a backup's id.
  const view: View =
    route.item === "recent" || route.item === "prepared"
      ? route.item
      : "backups";
  const preparedId = view === "prepared" ? route.tab : null;
  const prepared = preparedId
    ? restorePlans.find((plan) => plan.id === preparedId)
    : undefined;
  const backupId =
    view === "backups" ? route.item : prepared?.source_backup_request_id;
  const show = (next: View) =>
    go("Backups", "restore", { item: next === "backups" ? null : next });
  const views: Array<{ count?: number; label: string; value: View }> = [
    { label: "Backups", value: "backups" },
    { label: "Recent restores", value: "recent" },
  ];
  if (restorePlans.length > 0) {
    views.push({
      count: restorePlans.length,
      label: "Prepared",
      value: "prepared",
    });
  }
  const toolbar = (
    <Segmented label="Show" onChange={show} options={views} value={view} />
  );
  const available = dashboard.backupsEvidenceAvailable;
  const truncated =
    dashboard.backupsTruncated || dashboard.backupArtifactsTruncated;
  return (
    <>
      <PageSummary>
        {available &&
          view === "backups" &&
          rows.length > 0 &&
          `${rows.length}${truncated ? "+" : ""} ${rows.length === 1 ? "backup" : "backups"} can be restored. Choose one`}
      </PageSummary>
      {view === "recent" ? (
        <RecentRestores toolbar={toolbar} />
      ) : (
        <LoadProblem
          available={available}
          error={dashboard.backupsError}
          onRetry={dashboard.loadBackupRequestArtifactProjections}
          what="backups"
        >
          {view === "prepared" ? (
            <>
              {preparedId && !prepared && available && (
                <Notice tone="warn">
                  This restore plan is not in the current list. Choose another
                  plan.
                </Notice>
              )}
              <PreparedRestores toolbar={toolbar} />
            </>
          ) : (
            <ConsoleDataGrid
              columns={columns}
              defaultSorting={[{ desc: true, id: "made" }]}
              empty={
                <Empty
                  actions={
                    <RouteButton subpage="requests" view="Backups">
                      Show all backups
                    </RouteButton>
                  }
                  title="No backup can be restored"
                >
                  A backup can be restored once its file is stored.
                </Empty>
              }
              fill
              getRowId={(row) => row.id}
              itemLabel="backups"
              loading={!available}
              onOpenRow={(row) => go("Backups", "restore", { item: row.id })}
              rowHref={(row) => href("Backups", "restore", { item: row.id })}
              rows={rows}
              rowsTruncated={truncated}
              searchPlaceholder="Which server? Type its name"
              storageKey="vpsman.grid.backups.restoreSources"
              title="Backups that can be restored"
              toolbarActions={toolbar}
            />
          )}
          {backupId && (
            <RestoreSheet
              key={prepared?.id??backupId}
              backupId={backupId}
              onClose={() => show(view)}
              prepared={prepared}
              serverId={prepared?.target_client_id ?? route.tab}
            />
          )}
        </LoadProblem>
      )}
    </>
  );
}
