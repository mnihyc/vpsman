import { RefreshCw } from "lucide-react";
import { isBackupPlan } from "../../backups/planSchedule";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useScopedServers } from "../../console/useScopedServers";
import { ServerChoiceText } from "../../components/ServerChoiceText";
import { RouteLink, useServers } from "../../console/navigation";
import { useTableMemory } from "../../listMemory";
import { ServerNames } from "../../servers/ServerNames";
import { Button, HelpTip } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { listCount, type SavedList } from "./savedServerLists";
import {
  useSavedServerLists,
  type ListChange,
  type ListReview,
  type SavedServerLists as Lists,
} from "./useSavedServerLists";

/** Schedules, ping targets and shared pages whose servers are out of date. */
export function SavedServerLists() {
  const state = useSavedServerLists();
  const table = useTableMemory("settings:lists");
  const { name } = useServers();
  const { loaded, loading, reviewing } = state;
  const selected = useScopedServers();
  // Drift can add a selected server as well as remove one.
  const lists = selected
    ? state.lists.filter(
        (list) =>
          list.source.target_client_ids.some((id) => selected.has(id)) ||
          list.difference?.added.some((id) => selected.has(id)),
      )
    : state.lists;
  const outsideScope = lists.length === 0 && state.lists.length > 0;
  const ready = lists.filter((list) => list.blocked === null);
  return (
    <>
      <PageSummary>
        {loaded &&
          state.loadErrors.length === 0 &&
          !outsideScope &&
          (lists.length === 0
            ? "All saved server lists are up to date"
            : `${listCount(lists.length)} out of date`)}
        {lists.length > 0 && (
          <>
            {" "}
            <HelpTip label="saved server lists">
              Schedules, ping targets and shared pages keep the servers that
              matched when they were saved, so nothing starts on a new server by
              itself. Other servers match these by now.
            </HelpTip>
          </>
        )}
      </PageSummary>
      <PageActions>
        {ready.length > 0 && (
          <Button
            busy={reviewing}
            onClick={() => state.openReview(ready)}
            variant="primary"
          >
            {selected ? "Update matching lists" : "Update all"}{" "}
            {ready.length > 1 && ready.length}
          </Button>
        )}
      </PageActions>
      <Messages state={state} />
      <ConsoleDataGrid
        {...table}
        actions={[
          {
            description: () => "Their problems have to be solved first",
            disabled: (rows) =>
              reviewing || rows.every((row) => row.blocked !== null),
            label: "Update servers",
            onSelect: state.openReview,
          },
        ]}
        columns={columns(name)}
        empty={
          outsideScope ? (
            <ScopeEmpty title="No outdated lists for these servers" />
          ) : state.loadErrors.length > 0 && loaded ? (
            <Empty title="Not everything could be checked">
              What could be checked is up to date.
            </Empty>
          ) : (
            <Empty title="All saved server lists are up to date">
              Schedules, ping targets and shared pages keep the servers that
              matched when they were saved. When other servers match later, they
              are listed here.
            </Empty>
          )
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="lists"
        loading={!loaded || (loading && lists.length === 0)}
        rowActions={[
          {
            description: ([row]) => row.blocked ?? "",
            disabled: ([row]) => reviewing || row.blocked !== null,
            label: "Update servers",
            onSelect: state.openReview,
            quick: RefreshCw,
          },
        ]}
        rows={lists}
        searchable={lists.length > 10 || table.search !== ""}
        storageKey="vpsman.grid.system.staleSelectors"
        title="Saved server lists that are out of date"
      />
      <ReviewDialog state={state} />
    </>
  );
}

function Messages({ state }: { state: Lists }) {
  const { error, loadErrors, outcome } = state;
  const messages = [
    loadErrors.length > 0 && (
      <Notice
        action={
          <Button busy={state.loading} onClick={state.reload} size="sm">
            Try again
          </Button>
        }
        key="load"
        title="Not everything could be checked"
        tone="warn"
      >
        {loadErrors.join(" ")}
      </Notice>
    ),
    error && (
      <Notice
        key="error"
        onDismiss={state.dismissError}
        title="The update could not be prepared"
        tone="bad"
      >
        {error}
      </Notice>
    ),
    outcome && (
      <Notice
        key="outcome"
        onDismiss={state.dismissOutcome}
        title={
          outcome.updated > 0
            ? `Servers of ${listCount(outcome.updated)} updated, with problems`
            : "No list was updated"
        }
        tone={outcome.updated > 0 ? "warn" : "bad"}
      >
        <ul>
          {outcome.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </Notice>
    ),
  ].filter(Boolean);
  return messages.length > 0 ? (
    <div className="cfgMessages">{messages}</div>
  ) : null;
}

/* The list ----------------------------------------------------------------------------- */

function columns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<SavedList>[] {
  const change = (list: SavedList) =>
    list.blocked ??
    (list.difference
      ? [
          namesText("Added", list.difference.added, name),
          namesText("Removed", list.difference.removed, name),
        ]
          .filter(Boolean)
          .join(". ") || "Other servers match now"
      : "–");
  return [
    {
      cell: (row) => <ListLink list={row} />,
      header: "Name",
      id: "name",
      searchValue: (row) => row.name,
      sortValue: (row) => row.name,
      width: "fit",
    },
    {
      cell: (row) => row.what,
      header: "Kind",
      id: "kind",
      mobileState: true,
      searchValue: (row) => row.what,
      sortValue: (row) => row.what,
      width: "fit",
    },
    {
      cell: (row) =>
        row.blocked ? <Status tone="warn">{row.blocked}</Status> : change(row),
      header: "Since it was saved",
      id: "change",
      minSize: 220,
      searchValue: change,
      size: 420,
      tooltip: change,
      width: "grow",
    },
    {
      cell: (row) => <ServerChoiceText expression={row.expression} />,
      header: "Servers",
      headerTitle: "The filter that chooses the servers",
      id: "servers",
      searchValue: (row) => row.expression,
      size: 260,
      width: "grow",
    },
    {
      align: "end",
      cell: (row) => <Time value={row.updatedAt} />,
      header: "Last changed",
      hideBelow: 700,
      id: "updated",
      sortValue: (row) => row.updatedAt,
      width: "fit",
    },
  ];
}

function namesText(
  verb: string,
  ids: readonly string[],
  name: (clientId: string) => string,
): string | null {
  return ids.length > 0
    ? `${verb} (${ids.length}): ${ids.map(name).join(", ")}`
    : null;
}

function ListLink({ list }: { list: SavedList }) {
  const { name, resourceId: item } = list;
  if (list.kind === "ping") {
    return (
      <RouteLink item={item} subpage="ping_targets" view="Observability">
        {name}
      </RouteLink>
    );
  }
  if (list.kind === "share") {
    return (
      <RouteLink item={item} subpage="shared_views" view="Observability">
        {name}
      </RouteLink>
    );
  }
  return isBackupPlan(list.source) ? (
    <RouteLink item={item} subpage="policies" view="Backups">
      {name}
    </RouteLink>
  ) : (
    <RouteLink item={item} subpage="schedules" view="Automation">
      {name}
    </RouteLink>
  );
}

/* The review --------------------------------------------------------------------------- */

function ReviewDialog({ state }: { state: Lists }) {
  const { review } = state;
  const count = review?.changes.length ?? 0;
  const label = count === 1 ? "Update servers" : `Update ${listCount(count)}`;
  return (
    <ConfirmationPrompt
      confirmLabel={label}
      detail={review && whenText(review)}
      error={state.saveError}
      onCancel={state.closeReview}
      onConfirm={state.confirm}
      open={review !== null}
      pending={state.saving}
      size="lg"
      title={
        count === 1
          ? `Update the servers of ${review?.changes[0].name}?`
          : `Update the servers of ${listCount(count)}?`
      }
    >
      <ul className="setLists">
        {review?.changes.map((change) => (
          <ReviewedList change={change} key={`${change.what}:${change.id}`} />
        ))}
      </ul>
    </ConfirmationPrompt>
  );
}

/** What the new servers mean depends on what the list belongs to. */
function whenText({ ping, schedules, share }: ListReview): string {
  return [
    schedules.length > 0 &&
      "Schedules use the new servers from the next run on.",
    ping.length > 0 && "Ping targets are checked from the new servers at once.",
    share.length > 0 && "Shared pages show the new servers at once.",
  ]
    .filter(Boolean)
    .join(" ");
}

function ReviewedList({ change }: { change: ListChange }) {
  return (
    <li>
      <p>
        <strong>{change.name}</strong>{" "}
        <span className="muted">{change.what}</span>
      </p>
      <dl className="facts">
        {change.added.length > 0 && (
          <>
            <dt>Added ({change.added.length})</dt>
            <dd>
              <ServerNames ids={change.added} />
            </dd>
          </>
        )}
        {change.removed.length > 0 && (
          <>
            <dt>Removed ({change.removed.length})</dt>
            <dd>
              <ServerNames ids={change.removed} />
            </dd>
          </>
        )}
      </dl>
      {change.leavesNone && (
        <p className="fieldError">
          Its filter matches no server any more, so it would be left without
          any.
        </p>
      )}
    </li>
  );
}
