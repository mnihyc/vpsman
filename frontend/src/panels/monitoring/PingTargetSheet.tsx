import { Ellipsis, Star } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ServerChoiceText } from "../../components/ServerChoiceText";
import { RouteLink, useNavigation, useServers } from "../../console/navigation";
import {
  pingAddress,
  pingKind,
  pingRefusal,
  pingTargetState,
} from "../../monitoring/pingTargets";
import { useQueryParams } from "../../monitoring/queryState";
import type { PingTargetsData } from "../../monitoring/usePingTargets";
import type { ServerRow } from "../../servers/serverRow";
import { pingHint, pingText } from "../../servers/serverWords";
import { useServerRows } from "../../servers/useServerRows";
import type {
  PingTargetAssignmentView,
  PingTargetDetailView,
} from "../../types";
import { Button, IconButton, Menu } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
  toast,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { LoadNotice } from "../network/LoadNotice";
import { PingName } from "./PingTargetsPage";
import {
  serverCount,
  ServersOutdated,
} from "./ServerChanges";
import type { PingActions } from "./usePingActions";

/** One ping target: which servers check it, and whose card shows it. */
export function PingTargetSheet({
  actions,
  data,
  id,
  notice,
  onClose,
  onEdit,
  reason,
}: {
  actions: PingActions;
  data: PingTargetsData;
  /** Null keeps the sheet closed. */
  id: string | null;
  /** What the last change has left open. */
  notice: ReactNode;
  onClose: () => void;
  onEdit: (id: string) => void;
  /** Why this account may not change anything. */
  reason: string | null;
}) {
  const listed = data.targets.find((target) => target.id === id);
  const view = data.detail?.view ?? null;
  const target = listed ?? view?.target ?? null;
  const missing = target === null && data.loadedAt !== null;
  return (
    <Sheet
      actions={
        target && (
          <Menu
            items={[
              {
                disabledReason: reason,
                label: "Delete…",
                onSelect: () => actions.remove([target]),
                tone: "danger",
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      description={target && `${pingKind(target)} ${pingAddress(target)}`}
      footer={
        target && (
          <>
            <span data-align="start">
              <Button
                disabledReason={reason}
                onClick={() =>
                  target.enabled
                    ? actions.pause([target])
                    : actions.resume([target])
                }
              >
                {target.enabled ? "Pause" : "Resume"}
              </Button>
            </span>
            <Button
              disabledReason={reason}
              onClick={() => onEdit(target.id)}
              variant="primary"
            >
              Edit
            </Button>
          </>
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={target ? <PingName target={target} /> : "Ping target"}
    >
      {missing ? (
        <Empty
          actions={<Button onClick={onClose}>Show all ping targets</Button>}
          title="This ping target does not exist"
        >
          It may have been deleted.
        </Empty>
      ) : view && target ? (
        <PingTargetDetail
          actions={actions}
          data={data}
          key={target.id}
          notice={notice}
          reason={reason}
          view={{ ...view, target }}
        />
      ) : data.detail?.error ? (
        <LoadNotice
          error={data.detail.error}
          loadedAt={null}
          onRetry={() => void data.refresh()}
          what="Its servers"
        />
      ) : (
        <LoadingRows label="Loading the ping target" rows={5} />
      )}
    </Sheet>
  );
}

function PingTargetDetail({
  actions,
  data,
  notice,
  reason,
  view: { assignments, target },
}: {
  actions: PingActions;
  data: PingTargetsData;
  notice: ReactNode;
  reason: string | null;
  view: PingTargetDetailView;
}) {
  const pings = usePingCharts();
  const { name } = useServers();
  const { cards, rows } = useServerRows();
  const results = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows],
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const state = pingTargetState(target, data.outcomes[target.id]);
  const shown = assignments.filter((entry) => entry.is_primary).length;
  const columns = useServerColumns(results, target.id, shown > 0);

  async function showOnCards(chosen: PingTargetAssignmentView[]) {
    setBusy(true);
    setFailure(null);
    try {
      const result = await data.showOnCards(
        target,
        chosen.map((entry) => entry.client.id),
      );
      if (!result) return;
      toast({
        detail: result.error
          ? `The other ping targets could not be read again: ${result.error}`
          : undefined,
        title: `${target.name} is on the card of ${
          chosen.length === 1
            ? name(chosen[0].client.id)
            : serverCount(chosen.length)
        }`,
        tone: result.error ? "warn" : "ok",
      });
    } catch (error) {
      setFailure(pingRefusal(error, name).message);
    } finally {
      setBusy(false);
    }
  }

  const show: ConsoleDataGridAction<PingTargetAssignmentView> = {
    description: (chosen) =>
      reason ??
      (busy
        ? "The last choice is still being saved"
        : !target.enabled
          ? "It is paused. Resume it first"
          : chosen.every((entry) => entry.is_primary)
            ? "It is on their cards already"
            : "Replaces the ping target these cards show now"),
    disabled: (chosen) =>
      reason !== null ||
      busy ||
      !target.enabled ||
      chosen.length === 0 ||
      chosen.every((entry) => entry.is_primary),
    label: "Show on cards",
    onSelect: (chosen) => void showOnCards(chosen),
  };

  return (
    <div className="stack">
      {notice}
      {target.target_update_evidence_available &&
        target.target_update_available && (
          <ServersOutdated
            onReview={() => actions.updateServers([target])}
            reason={reason}
          />
        )}
      {failure && (
        <Notice
          onDismiss={() => setFailure(null)}
          title="The cards were not changed"
          tone="bad"
        >
          {failure}
        </Notice>
      )}
      <Facts
        items={[
          {
            label: "State",
            value: (
              <>
                <Status tone={state.tone}>{state.label}</Status>
                {state.detail && (
                  <span className="monAside">{state.detail}</span>
                )}{" "}
                {target.runtime_sync.state === "failed" && (
                  <RouteLink subpage="overview" view="Config">
                    Open Configuration
                  </RouteLink>
                )}
              </>
            ),
          },
          {
            label: "Servers",
            value: (
              <>
                <ServerChoiceText expression={target.selector_expression} />
                {!target.target_update_evidence_available && (
                  <span className="monAside">
                    Cannot check whether others match now
                  </span>
                )}
              </>
            ),
          },
        ]}
      />
      <div className="monSheetGrid">
        <ConsoleDataGrid
          actions={[show]}
          columns={columns}
          defaultPageSize={100}
          empty={
            <Empty compact title="No server checks this target">
              Edit it and choose servers.
            </Empty>
          }
          getRowId={(entry) => entry.client.id}
          itemLabel="servers"
          onOpenRow={(entry) => pings.open(entry.client.id)}
          rowActions={[
            show,
            {
              label: "Open server",
              onSelect: ([entry]) => pings.open(entry.client.id),
            },
          ]}
          rowHref={(entry) => pings.href(entry.client.id)}
          rows={assignments}
          searchPlaceholder="Filter servers"
          storageKey="vpsman.observability.pingTargets.servers"
          title={`Servers that check ${target.name}`}
        />
      </div>
      {cards.error && (
        <p className="muted">
          Current results could not be read: {cards.error}
        </p>
      )}
      <Disclosure label="Technical details">
        <Facts
          items={[
            {
              label: "Target id",
              value: <CopyValue label="target id" value={target.id} />,
            },
            {
              label: "Selector",
              value: (
                <CopyValue
                  label="selector"
                  value={target.selector_expression}
                />
              ),
            },
            {
              label: "Generation",
              value: `${target.generation}, goes up when its history starts again`,
            },
            { label: "Created", value: <Time value={target.created_at} /> },
            { label: "Changed", value: <Time value={target.updated_at} /> },
            { label: "On the servers", value: target.runtime_sync.reason },
          ]}
        />
      </Disclosure>
    </div>
  );
}

/** Coming from a ping target, a server opens with its ping charts. */
function usePingCharts() {
  const { openServer, serverHref } = useNavigation();
  const [, changeParams] = useQueryParams();
  return {
    href: (id: string) =>
      `${window.location.pathname}?show=ping${serverHref(id, "metrics")}`,
    open: (id: string) => {
      openServer(id, "metrics");
      changeParams({ show: "ping" }, { replace: true });
    },
  };
}

function useServerColumns(
  results: ReadonlyMap<string, ServerRow>,
  targetId: string,
  anyShown: boolean,
): ConsoleDataGridColumn<PingTargetAssignmentView>[] {
  const { name } = useServers();
  return useMemo(() => {
    /** The card of a server knows only the target it shows. */
    const result = (entry: PingTargetAssignmentView) => {
      const row = results.get(entry.client.id);
      return row?.card?.primary_ping?.target_id === targetId ? row.ping : null;
    };
    const columns: ConsoleDataGridColumn<PingTargetAssignmentView>[] = [
      {
        cell: (entry) => name(entry.client.id),
        header: "Server",
        id: "server",
        searchValue: (entry) =>
          `${name(entry.client.id)} ${entry.client.id} ${entry.client.tags.join(" ")}`,
        sortValue: (entry) => name(entry.client.id),
        width: "fit",
      },
      {
        cell: (entry) =>
          entry.is_primary ? (
            <span className="monStar">
              <Star aria-hidden />
              Shown
            </span>
          ) : (
            <span className="muted">–</span>
          ),
        header: "On its card",
        id: "primary",
        mobileState: true,
        searchValue: (entry) => (entry.is_primary ? "shown on card" : ""),
        sortValue: (entry) => (entry.is_primary ? 0 : 1),
        width: "fit",
      },
      {
        cell: (entry) => {
          const ping = result(entry);
          if (!ping) return <span className="muted">–</span>;
          return ping.state === "ok" ? (
            pingText(ping)
          ) : (
            <Status tone={ping.tone}>{pingText(ping)}</Status>
          );
        },
        header: "Now",
        headerTitle:
          "Known here for servers that show this target on their card",
        id: "now",
        sortValue: (entry) => result(entry)?.latencyMs ?? -1,
        tooltip: (entry) => {
          const ping = result(entry);
          return ping ? pingHint(ping) : "Open the server for its results";
        },
        width: "fit",
      },
      {
        cell: (entry) => <Time value={entry.assigned_at} />,
        header: "Since",
        id: "since",
        sortValue: (entry) => entry.assigned_at,
        tooltip: () => null,
        width: "grow",
      },
    ];
    return anyShown ? columns : columns.filter((column) => column.id !== "now");
  }, [anyShown, name, results, targetId]);
}
