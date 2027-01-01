import { useEffect, useMemo } from "react";
import { ConsoleDataGrid } from "../../components/ConsoleDataGrid";
import { LoadProblem } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { useBackupRows } from "../../hooks/useBackupRows";
import { useTableMemory } from "../../listMemory";
import { Empty } from "../../ui/display";
import { PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import { historyColumns } from "./BackupHistoryPage";
import { RestoreSheet } from "./restore/RestoreSheet";
import { useBackupActions } from "./useBackupActions";

/** Choose a backup to bring back. */
export function RestorePage() {
  const { dashboard } = useConsole();
  const { go, href, leave, route } = useNavigation();
  const { name } = useServers();
  // The same backups as in the history, so what is searched for there counts here.
  const { onSearchChange, search } = useTableMemory("backups");
  const { problem, rowActions } = useBackupActions();
  const {
    backupPoliciesEvidenceAvailable,
    documentVisible,
    loadBackupPolicies,
    loadMigrationLinks,
    loadRestorePlans,
  } = dashboard;
  const columns = useMemo(
    () => historyColumns(name).filter((column) => column.id !== "state"),
    [name],
  );
  // A restore to another server says what it replaces.
  const toAnother = Boolean(route.item && route.tab);
  useEffect(() => {
    if (!documentVisible || !toAnother) return;
    void loadRestorePlans();
    void loadMigrationLinks();
  }, [documentVisible, toAnother, loadRestorePlans, loadMigrationLinks]);
  // The list names the plan that made a backup.
  useEffect(() => {
    if (documentVisible && !backupPoliciesEvidenceAvailable)
      void loadBackupPolicies();
  }, [backupPoliciesEvidenceAvailable, documentVisible, loadBackupPolicies]);
  const { available, rows, remote, refresh } = useBackupRows("state = ready");
  const count = remote.total;
  return (
    <>
      <PageSummary>
        {available &&
          count > 0 &&
          `${count} ${count === 1 ? "backup" : "backups"} can be restored. Choose one`}
      </PageSummary>
      <LoadProblem
        available={available}
        error={remote.queryError ? null : remote.error}
        onRetry={refresh}
        what="backups"
      >
        {problem && <div className="pageNotice">{problem}</div>}
        <ConsoleDataGrid
          columns={columns}
          defaultSorting={[{ desc: true, id: "made" }]}
          empty={
            <Empty
              actions={
                <RouteButton subpage="requests" tab="all" view="Backups">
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
          onSearchChange={onSearchChange}
          rowActions={rowActions}
          rowHref={(row) => href("Backups", "restore", { item: row.id })}
          rows={rows}
          remote={remote}
          search={search}
          searchPlaceholder="Which server? Type its name"
          storageKey="vpsman.grid.backups.restoreSources"
          title="Backups that can be restored"
        />
      </LoadProblem>
      {route.item && (
        <RestoreSheet
          key={route.item}
          backupId={route.item}
          onClose={() => leave("Backups", "restore")}
          serverId={route.tab}
        />
      )}
    </>
  );
}
