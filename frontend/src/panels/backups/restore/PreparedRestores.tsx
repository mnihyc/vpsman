import type { ReactNode } from "react";
import { contentsText } from "../../../backups/backupRows";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useServers } from "../../../console/navigation";
import type { MigrationLinkRecord, RestorePlanRecord } from "../../../types";
import { Time } from "../../../ui/display";
import { timestampMillis } from "../../../utils";

type Row = { link: MigrationLinkRecord | null; plan: RestorePlanRecord };

/**
 * Restores somebody has written down, and servers that were replaced. Opening
 * one continues where it was left: same backup, same server.
 */
export function PreparedRestores({ toolbar }: { toolbar: ReactNode }) {
  const { migrationLinks, restorePlans } = useConsole().dashboard;
  const { go, href } = useNavigation();
  const { name } = useServers();
  const links = new Map(
    migrationLinks.map((link) => [link.restore_plan_id, link]),
  );
  const rows = restorePlans.map((plan) => ({
    link: links.get(plan.id) ?? null,
    plan,
  }));
  const address = ({ plan }: Row) => ({
    item: plan.source_backup_request_id,
    tab:
      plan.target_client_id === plan.source_client_id
        ? null
        : plan.target_client_id,
  });
  return (
    <ConsoleDataGrid
      columns={columns(name)}
      defaultSorting={[{ desc: true, id: "created" }]}
      fill
      getRowId={({ plan }) => plan.id}
      itemLabel="prepared restores"
      onOpenRow={(row) => go("Backups", "restore", address(row))}
      rowHref={(row) => href("Backups", "restore", address(row))}
      rows={rows}
      searchPlaceholder="Filter by server or note"
      storageKey="vpsman.grid.backups.preparedRestores"
      title="Prepared restores"
      toolbarActions={toolbar}
    />
  );
}

function columns(
  name: (clientId: string) => string,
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
          <span className="muted">No</span>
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
      searchValue: ({ link, plan }) => `${link?.note ?? ""} ${plan.note ?? ""}`,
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
