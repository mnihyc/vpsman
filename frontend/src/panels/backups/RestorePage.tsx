import { useEffect, useMemo } from "react";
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
  const { dashboard, permissions, scope } = useConsole();
  const { go, href, route } = useNavigation();
  const { name } = useServers();
  const {
    documentVisible,
    loadFileTransfers,
    loadMigrationLinks,
    loadRestorePlans,
    restorePlans,
    restorePlansKnown,
  } = dashboard;
  const plans = useMemo(() => {
    if (!scope.active) return restorePlans;
    const ids = new Set(scope.agents.map((agent) => agent.id));
    return restorePlans.filter(
      (plan) =>
        ids.has(plan.source_client_id) || ids.has(plan.target_client_id),
    );
  }, [scope.active, scope.agents, restorePlans]);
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
  const needsDrafts =
    view === "prepared" || (view === "backups" && !!backupId && !!route.tab);
  useEffect(() => {
    if (!documentVisible || !needsDrafts) return;
    void loadRestorePlans();
    void loadMigrationLinks();
  }, [documentVisible, needsDrafts, loadRestorePlans, loadMigrationLinks]);
  useEffect(() => {
    if (documentVisible && backupId && permissions.readJobDetails)
      void loadFileTransfers();
  }, [
    documentVisible,
    backupId,
    permissions.readJobDetails,
    loadFileTransfers,
  ]);

  const show = (next: View) =>
    go("Backups", "restore", { item: next === "backups" ? null : next });
  const views: Array<{ count?: number; label: string; value: View }> = [
    { label: "Backups", value: "backups" },
    { label: "Recent restores", value: "recent" },
    {
      count: restorePlansKnown ? plans.length : undefined,
      label: "Prepared",
      value: "prepared",
    },
  ];
  const toolbar = (
    <Segmented label="Show" onChange={show} options={views} value={view} />
  );
  const { available, rows, remote, refresh } = useBackupRows(
    "state = ready",
    undefined,
    view === "backups",
  );
  const count = remote.total;
  const known = view === "prepared" ? restorePlansKnown : available;
  const error =
    view === "prepared"
      ? dashboard.backupSourcesError(["restorePlans", "migrationLinks"])
      : remote.queryError
        ? null
        : remote.error;
  return (
    <>
      <PageSummary>
        {available &&
          view === "backups" &&
          count > 0 &&
          `${count} ${count === 1 ? "backup" : "backups"} can be restored. Choose one`}
      </PageSummary>
      {view === "recent" ? (
        <RecentRestores toolbar={toolbar} />
      ) : (
        <>
          {error && !known && <div className="pageNotice">{toolbar}</div>}
          <LoadProblem
            available={known}
            error={error}
            onRetry={
              view === "prepared"
                ? () => Promise.all([loadRestorePlans(), loadMigrationLinks()])
                : refresh
            }
            what={view === "prepared" ? "prepared restores" : "backups"}
          >
            {view === "prepared" ? (
              <>
                {preparedId && !prepared && dashboard.restorePlansKnown && (
                  <Notice tone="warn">
                    This restore plan is not in the current list. Choose another
                    plan.
                  </Notice>
                )}
                <PreparedRestores plans={plans} toolbar={toolbar} />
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
                remote={remote}
                searchPlaceholder="Which server? Type its name"
                storageKey="vpsman.grid.backups.restoreSources"
                title="Backups that can be restored"
                toolbarActions={toolbar}
              />
            )}
          </LoadProblem>
        </>
      )}
      {backupId && (
        <RestoreSheet
          key={prepared?.id ?? backupId}
          backupId={backupId}
          onClose={() => show(view)}
          prepared={prepared}
          serverId={prepared?.target_client_id ?? route.tab}
        />
      )}
    </>
  );
}
