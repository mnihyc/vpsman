import { Plus, RefreshCw } from "lucide-react";
import { useMemo, useRef } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useScopedAssignments } from "../../console/useScopedServers";
import { useNavigation } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import {
  sharesByStatus,
  shareStatus,
  visibilityText,
  type ShareStatus,
} from "../../monitoring/shares";
import { useListRoute } from "../../monitoring/useListRoute";
import { useMonitoringAccess } from "../../monitoring/useMonitoringAccess";
import { useSharedPages } from "../../monitoring/useSharedPages";
import { useHandedServers } from "../../serverHandover";
import type { MonitoringShareView } from "../../types";
import { Button, IconButton, Segmented } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { timestampMillis } from "../../utils";
import { LoadNotice } from "../network/LoadNotice";
import { SharedPageForm } from "./SharedPageForm";
import { SharedPageSheet } from "./SharedPageSheet";
import { useShareActions } from "./useShareActions";
import {
  ShareLinkDialog,
  useShareLinks,
  type ShareLinks,
} from "./useShareLinks";

const SHOWN: Record<ShareStatus, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

/** Read-only pages for people without an account. */
export function SharedPagesPage() {
  const list = useListRoute("shared_views");
  const { go, route } = useNavigation();
  const { shareReason } = useMonitoringAccess();
  const data = useSharedPages();
  const reason = shareReason ?? data.blockedReason;
  const links = useShareLinks(data);
  const handed = useHandedServers("monitoring.shared");
  // Servers chosen elsewhere are for the first form only.
  const handedRef = useRef(handed);
  const [status, setStatus] = useListMemory<ShareStatus>(
    "shared:status",
    "active",
  );
  const memory = useTableMemory("shared");
  const shareAgain = (share: MonitoringShareView) =>
    go("Observability", "shared_views", { item: share.id, tab: "copy" });
  const actions = useShareActions({
    data,
    onCopyLink: links.copy,
    onEdit: (share) => list.edit(share.id),
    onOpenPage: links.open,
    onShareAgain: shareAgain,
    reason,
  });
  const {
    rows: shares,
    empty: outsideScope,
    mixed,
  } = useScopedAssignments(data.shares);
  const grouped = sharesByStatus(shares);
  const rows = grouped[status];
  const columns = useShareColumns(status, links, reason);
  const copying = list.openId !== null && route.tab === "copy";
  const opened = data.shares.find((share) => share.id === list.openId) ?? null;
  const formOpen =
    list.creating ||
    (copying && opened !== null) ||
    (list.editing && opened !== null && shareStatus(opened) === "active");

  const create = (inHeader = false) => (
    <Button
      disabledReason={shareReason}
      icon={Plus}
      iconOnPhone={inHeader}
      onClick={list.create}
      variant="primary"
    >
      New shared page
    </Button>
  );

  return (
    <>
      <PageSummary>
        {data.loadedAt !== null &&
          grouped.active.length > 0 &&
          `${grouped.active.length} active`}
        {mixed &&
          grouped.active.length > 0 &&
          " · Includes servers outside the filter"}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={data.loading}
          icon={RefreshCw}
          label="Refresh"
          onClick={() => void data.refresh()}
        />
        {create(true)}
      </PageActions>
      {(data.error || data.blockedReason) && (
        <div className="pageNotice monNotices">
          <LoadNotice
            error={data.error}
            loadedAt={data.loadedAt}
            onRetry={() => void data.refresh()}
            what="The shared pages"
          />
          {!data.error && data.blockedReason && !data.loading && (
            <Notice
              action={
                <Button onClick={() => void data.refresh()} size="sm">
                  Refresh
                </Button>
              }
              title="The servers were updated, but the list could not be read again"
              tone="warn"
            >
              Nothing can be changed here until it has been read.
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        {...memory}
        actions={actions.forRows}
        columns={columns}
        defaultPageSize={100}
        empty={
          outsideScope && !data.error ? (
            <ScopeEmpty title="No shared pages for these servers" />
          ) : (
            <Empty
              actions={
                status === "active" && !data.error ? (
                  create()
                ) : status !== "active" && !data.error ? (
                  <Button onClick={() => setStatus("active")}>
                    Show active pages
                  </Button>
                ) : undefined
              }
              title={
                data.error
                  ? "Shared pages are not available"
                  : status === "active"
                    ? "No shared pages"
                    : status === "expired"
                      ? "No page has expired"
                      : "No page was revoked"
              }
            >
              {status === "active" &&
                !data.error &&
                "A shared page shows the state and metrics of some servers to people without an account. They only need the link."}
            </Empty>
          )
        }
        fill
        getRowId={(share) => share.id}
        itemLabel="shared pages"
        loading={data.loadedAt === null && !data.error}
        onOpenRow={(share) => list.open(share.id)}
        pageResetKey={status}
        rowActions={actions.forOne}
        rowHref={(share) => list.href(share.id)}
        rows={rows}
        searchPlaceholder="Filter by name or servers"
        storageKey="vpsman.monitoring.sharedViews"
        title={`${SHOWN[status]} shared pages`}
        toolbarActions={
          <Segmented
            label="Show"
            onChange={setStatus}
            options={(Object.keys(SHOWN) as ShareStatus[]).map((value) => ({
              count: grouped[value].length,
              label: SHOWN[value],
              value,
            }))}
            value={status}
          />
        }
      />
      <SharedPageSheet
        actions={actions}
        data={data}
        id={formOpen ? null : list.openId}
        links={links}
        onClose={list.close}
        onEdit={(share) => list.edit(share.id)}
        onShareAgain={shareAgain}
        reason={reason}
      />
      {formOpen && !shareReason && (
        <SharedPageForm
          data={data}
          edited={list.editing ? opened : null}
          key={`${list.openId}:${route.tab}`}
          onClose={() => {
            handedRef.current = null;
            list.closeForm();
          }}
          onCreated={(link) => {
            handedRef.current = null;
            setStatus("active");
            list.showList();
            links.show(link);
          }}
          template={copying ? opened : handedRef.current}
        />
      )}
      <ShareLinkDialog onClose={() => links.show(null)} shown={links.shown} />
    </>
  );
}

/** Less than a day is left. */
function endsSoon(share: MonitoringShareView): boolean {
  return timestampMillis(share.expires_at) - Date.now() < 86_400_000;
}

function useShareColumns(
  status: ShareStatus,
  links: ShareLinks,
  reason: string | null,
): ConsoleDataGridColumn<MonitoringShareView>[] {
  const { busyId, copy } = links;
  // The handler changes with every render, the table should not.
  const latest = useRef(copy);
  latest.current = copy;
  return useMemo(() => {
    const end: ConsoleDataGridColumn<MonitoringShareView> =
      status === "revoked"
        ? {
            cell: (share) => <Time value={share.revoked_at} />,
            header: "Revoked",
            id: "expires",
            sortValue: (share) =>
              share.revoked_at ? timestampMillis(share.revoked_at) : 0,
            tooltip: () => null,
            width: "fit",
          }
        : {
            cell: (share) => (
              <span
                className={
                  status === "active" && endsSoon(share) ? "monSoon" : undefined
                }
              >
                <Time value={share.expires_at} />
              </span>
            ),
            header: status === "active" ? "Expires" : "Expired",
            id: "expires",
            sortValue: (share) => timestampMillis(share.expires_at),
            tooltip: () => null,
            width: "fit",
          };
    const columns: ConsoleDataGridColumn<MonitoringShareView>[] = [
      {
        cell: (share) => share.name,
        header: "Name",
        id: "name",
        minSize: 160,
        mobilePrimary: true,
        searchValue: (share) => `${share.name} ${share.id}`,
        sortValue: (share) => share.name,
        width: "fit",
      },
      {
        cell: (share) => (
          <>
            {share.target_count.toLocaleString("en")}
            {status === "active" &&
              share.target_update_evidence_available &&
              share.target_update_available && (
                <span className="monAside">
                  <Status
                    detail="The saved choice matches other servers than this page shows. Update the servers to take them over."
                    tone="warn"
                  >
                    others match now
                  </Status>
                </span>
              )}
          </>
        ),
        header: "Servers",
        id: "targets",
        searchValue: (share) =>
          `${share.selector_expression} ${share.target_client_ids.join(" ")} ${share.target_update_available ? "others match now" : ""}`,
        sortValue: (share) => share.target_count,
        tooltip: () => null,
        width: "fit",
      },
      {
        cell: (share) =>
          visibilityText(share.visibility) ?? (
            <span className="muted">Only names and state</span>
          ),
        header: "Shows",
        hideBelow: 1000,
        id: "visibility",
        minSize: 160,
        size: 320,
        sortValue: (share) => visibilityText(share.visibility) ?? "",
        width: "grow",
      },
      end,
      {
        cell: (share) => <Time value={share.last_visited_at} />,
        header: "Last visit",
        id: "last_accessed",
        sortValue: (share) =>
          share.last_visited_at ? timestampMillis(share.last_visited_at) : 0,
        tooltip: () => null,
        width: "fit",
      },
      {
        align: "end",
        cell: (share) =>
          share.visitor_count > 0 ? (
            share.visitor_count.toLocaleString("en")
          ) : (
            <span className="muted">–</span>
          ),
        header: "Visitors",
        id: "visitors",
        sortValue: (share) => share.visitor_count,
        width: "fit",
      },
      {
        cell: (share) => <Time value={share.created_at} />,
        header: "Created",
        hideBelow: 1340,
        id: "created",
        sortValue: (share) => timestampMillis(share.created_at),
        tooltip: () => null,
        width: "fit",
      },
    ];
    if (status !== "active") return columns;
    return [
      ...columns,
      {
        cell: (share) => (
          <span onClick={(event) => event.stopPropagation()}>
            <Button
              aria-label={`Copy link for ${share.name}`}
              busy={busyId === share.id}
              disabledReason={reason}
              onClick={() => latest.current(share)}
              size="sm"
            >
              Copy link
            </Button>
          </span>
        ),
        header: "Link",
        id: "link",
        tooltip: () => null,
        width: "fit",
      },
    ];
  }, [busyId, reason, status]);
}
