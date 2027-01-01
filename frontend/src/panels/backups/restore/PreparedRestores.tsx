import { useEffect, useMemo } from "react";
import { contentsText } from "../../../backups/backupRows";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { LoadProblem } from "../../../components/LoadProblem";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { useTableMemory } from "../../../listMemory";
import type { MigrationLinkRecord, RestorePlanRecord } from "../../../types";
import { Empty, Notice, Time } from "../../../ui/display";
import { timestampMillis } from "../../../utils";
import { RestoreSheet } from "./RestoreSheet";

type Row = { link: MigrationLinkRecord | null; plan: RestorePlanRecord };

/**
 * Restores somebody has written down, and servers that were replaced. Opening
 * one continues the selected plan, including its destination and scope.
 */
export function PreparedRestoresPage() {
  const { dashboard, scope } = useConsole();
  const {
    documentVisible,
    loadMigrationLinks,
    loadRestorePlans,
    migrationLinks,
    migrationLinksKnown,
    restorePlans,
    restorePlansKnown,
  } = dashboard;
  const { go, href, leave, route } = useNavigation();
  const { name } = useServers();
  const { onSearchChange, search } = useTableMemory("restores:prepared");
  useEffect(() => {
    if (!documentVisible) return;
    void loadRestorePlans();
    void loadMigrationLinks();
  }, [documentVisible, loadMigrationLinks, loadRestorePlans]);
  const rows = useMemo(() => {
    const links = new Map(
      migrationLinks.map((link) => [link.restore_plan_id, link]),
    );
    const ids = new Set(scope.agents.map((agent) => agent.id));
    return restorePlans
      .filter(
        (plan) =>
          !scope.active ||
          ids.has(plan.source_client_id) ||
          ids.has(plan.target_client_id),
      )
      .map((plan) => ({ link: links.get(plan.id) ?? null, plan }));
  }, [migrationLinks, restorePlans, scope.active, scope.agents]);
  // Multiple drafts can share a backup and destination. Each plan has
  // its own paths, note and optional migration link.
  const address = ({ plan }: Row) => ({ item: plan.id });
  const opened = restorePlans.find((plan) => plan.id === route.item);
  return (
    <>
      <LoadProblem
        available={restorePlansKnown}
        error={dashboard.backupSourcesError(["restorePlans", "migrationLinks"])}
        onRetry={() => Promise.all([loadRestorePlans(), loadMigrationLinks()])}
        what="prepared restores"
      >
        {route.item && !opened && restorePlansKnown && (
          <Notice tone="warn">
            This restore plan is not in the current list. Choose another plan.
          </Notice>
        )}
        <ConsoleDataGrid
          columns={columns(name, migrationLinksKnown)}
          loading={!restorePlansKnown}
          empty={
            <Empty
              title="No prepared restores here"
              actions={
                <RouteButton subpage="restore" view="Backups">
                  Choose a backup
                </RouteButton>
              }
            >
              Choose a backup and save the destination and paths as a draft.
            </Empty>
          }
          defaultSorting={[{ desc: true, id: "created" }]}
          fill
          getRowId={({ plan }) => plan.id}
          itemLabel="prepared restores"
          onOpenRow={(row) => go("Backups", "restore_drafts", address(row))}
          onSearchChange={onSearchChange}
          rowHref={(row) => href("Backups", "restore_drafts", address(row))}
          rows={rows}
          search={search}
          searchPlaceholder="Filter by server or note"
          storageKey="vpsman.grid.backups.preparedRestores"
          title="Prepared restores"
        />
      </LoadProblem>
      {opened && (
        <RestoreSheet
          key={opened.id}
          backupId={opened.source_backup_request_id}
          onClose={() => leave("Backups", "restore_drafts")}
          prepared={opened}
          serverId={opened.target_client_id}
        />
      )}
    </>
  );
}

function columns(
  name: (clientId: string) => string,
  linksKnown: boolean,
): ConsoleDataGridColumn<Row>[] {
  return [
    {
      cell: ({ plan }) => name(plan.source_client_id),
      header: "Backup of",
      id: "source",
      searchValue: ({ plan }) =>
        `${name(plan.source_client_id)} ${plan.source_client_id} ${plan.id}`,
      sortValue: ({ plan }) => name(plan.source_client_id).toLowerCase(),
      width: "fit",
    },
    {
      cell: ({ plan }) => name(plan.target_client_id),
      header: "Restore to",
      id: "target",
      searchValue: ({ plan }) =>
        `${name(plan.target_client_id)} ${plan.target_client_id}`,
      sortValue: ({ plan }) => name(plan.target_client_id).toLowerCase(),
      width: "fit",
    },
    {
      cell: ({ link }) =>
        link ? (
          <>
            Yes, since <Time value={link.created_at} />
          </>
        ) : (
          <span className="muted">{linksKnown ? "No" : "Unknown"}</span>
        ),
      header: "Replaces it",
      id: "replaces",
      searchValue: ({ link }) => (link ? "replaces" : ""),
      sortValue: ({ link }) => (link ? timestampMillis(link.created_at) : 0),
      width: "fit",
    },
    {
      cell: ({ link, plan }) =>
        link?.note ?? plan.note ?? <span className="muted">–</span>,
      header: "Note",
      id: "note",
      minSize: 120,
      searchValue: ({ link, plan }) =>
        `${plan.id} ${link?.note ?? ""} ${plan.note ?? ""}`,
      size: 220,
      width: "grow",
    },
    {
      cell: ({ plan }) => contentsText(plan),
      header: "Contents",
      id: "contents",
      minSize: 110,
      searchValue: ({ plan }) => plan.paths.join(" "),
      size: 180,
      width: "grow",
    },
    {
      cell: ({ plan }) => <Time value={plan.created_at} />,
      header: "Prepared",
      id: "created",
      sortValue: ({ plan }) => timestampMillis(plan.created_at),
      width: "fit",
    },
  ];
}
