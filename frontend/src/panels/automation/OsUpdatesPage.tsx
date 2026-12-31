import { ChevronDown, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { JobOutcome } from "../../components/JobOutcome";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import { useNavigation, useServers } from "../../console/navigation";
import {
  checkBlocked,
  providerLabel,
  serversToUpdate,
  serverUpdates,
  systemLabel,
  updatesNeedAttention,
  updatesRank,
  updatesState,
  updatesSummary,
  type ServerUpdates,
  type UpdatesState,
} from "../../osUpdates/packagePlans";
import { serverCount } from "../../runTargets";
import {
  Button,
  ButtonGroup,
  IconButton,
  Menu,
  Segmented,
} from "../../ui/controls";
import { Notice, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import { LoadProblem } from "../../components/LoadProblem";
import {
  InstallReview,
  installSelection,
  type InstallSelection,
} from "./InstallReview";
import { ServerUpdatesSheet } from "./ServerUpdatesSheet";
import { usePackageUpdates } from "./usePackageUpdates";

type Filter = "all" | "attention" | "restart" | "unchecked" | "updates";
const FILTERS: readonly Filter[] = [
  "all",
  "updates",
  "restart",
  "unchecked",
  "attention",
];

type Row = ServerUpdates & { state: UpdatesState };

export function OsUpdatesPage() {
  const { agents, scope, permissions } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const { name } = useServers();

  // The address names a filter or the open server, which takes its place.
  const tab = route.tab ?? "all";
  const isFilter = (FILTERS as readonly string[]).includes(tab);
  const lastFilter = useRef<Filter>("all");
  if (isFilter) lastFilter.current = tab as Filter;
  const filter = lastFilter.current;
  const openId = isFilter ? null : tab;

  const updates = usePackageUpdates(openId);
  const { installs, plans } = updates;
  const [review, setReview] = useState<InstallSelection | null>(null);
  const isInstalling = (id: string) => !!installs.get(id)?.running;
  const denied = permissions.runJobs
    ? null
    : "Your account may not run update jobs";
  // Until the lists are known, a row would claim that nothing was checked.
  const rows: Row[] = (plans === null ? [] : serverUpdates(agents, plans)).map(
    (row) => ({
      ...row,
      state: updatesState(row.plan, {
        installFailure: installs.get(row.server.id)?.failure,
        installing: isInstalling(row.server.id),
      }),
    }),
  );
  const inScope = useMemo(
    () => new Set(scope.agents.map((server) => server.id)),
    [scope.agents],
  );
  const listed = rows.filter((row) => inScope.has(row.server.id));
  const counts = Object.fromEntries(
    FILTERS.map((value) => [
      value,
      listed.filter((row) => inFilter(row, value)).length,
    ]),
  ) as Record<Filter, number>;
  const checkable = (row: Row) =>
    !checkBlocked(row) &&
    row.state.code !== "installing" &&
    row.state.code !== "checking";
  const displayed = listed.filter((row) => inFilter(row, filter));
  const opened = rows.find((row) => row.server.id === openId) ?? null;
  const next =
    serversToUpdate(displayed).find(
      ({ server }) => server.id !== openId && !isInstalling(server.id),
    ) ?? null;

  const open = (id: string | null) =>
    go("Automation", "os_updates", {
      tab: id ?? (filter === "all" ? null : filter),
    });
  // Which servers can fetch new package lists is only known from their lists.
  // A click before those have arrived counts as soon as they are there.
  const [asked, setAsked] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!asked || plans === null) return;
    setAsked(null);
    const chosen = displayed.filter(
      (row) => asked.has(row.server.id) && checkable(row),
    );
    if (!denied && chosen.length) void updates.check(chosen, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resolve the initial click only once
  }, [asked, plans]);

  function showInstall(rows: readonly ServerUpdates[]) {
    const selection = installSelection(rows, isInstalling);
    if (!denied && selection.ready.length) setReview(selection);
  }
  const installReason = (chosen: Row[]) => {
    if (denied) return denied;
    const selection = installSelection(chosen, isInstalling);
    return selection.ready.length
      ? null
      : selection.excluded.length === 1
        ? selection.excluded[0].reason
        : "Choose servers with a current package list and available updates";
  };
  const bulkActions: ConsoleDataGridAction<Row>[] = [
    {
      disabled: (rows) => !!installReason(rows),
      description: (rows) =>
        installReason(rows) ?? "Review the selected package lists together",
      label: "Install selected",
      onSelect: showInstall,
    },
    {
      description: () => denied ?? "Check selected servers",
      disabled: (chosen) =>
        !!denied || updates.starting || !chosen.some(checkable),
      label: "Check for updates",
      onSelect: (chosen) => void updates.check(chosen.filter(checkable), true),
    },
    {
      description: () => denied ?? "Faster, and needs no unlock",
      disabled: (chosen) =>
        !!denied || updates.starting || !chosen.some(checkable),
      label: "Check without new package lists",
      onSelect: (chosen) => void updates.check(chosen.filter(checkable), false),
    },
  ];

  function renderActions(matching: Row[], selected: Row[]) {
    const reachable = (selected.length ? selected : matching).filter(checkable);
    const selection = installSelection(matching, isInstalling);
    const cannotCheck =
      denied ??
      (plans === null
        ? updates.error && "The lists could not be loaded"
        : reachable.length === 0 && "No matching server is ready to check");
    return (
      <PageActions>
        {!selected.length && selection.ready.length > 0 && (
          <Button disabledReason={denied} onClick={() => showInstall(matching)}>
            Install on {serverCount(selection.ready.length)}
          </Button>
        )}
        <ButtonGroup label="Check for updates">
          <Button
            busy={updates.starting || !!asked}
            disabledReason={cannotCheck}
            icon={RefreshCw}
            onClick={() =>
              plans === null
                ? setAsked(new Set(inScope))
                : void updates.check(reachable, true)
            }
            tooltip={plans && `Asks ${serverCount(reachable.length)}`}
            variant="primary"
          >
            {selected.length ? "Check selected" : "Check for updates"}
          </Button>
          <Menu
            items={[
              {
                description: "Faster, and needs no unlock",
                disabled: updates.starting,
                disabledReason:
                  plans === null && !updates.error
                    ? "The lists are still loading"
                    : cannotCheck || null,
                label: "Check without new package lists",
                onSelect: () => void updates.check(reachable, false),
              },
            ]}
            label="More ways to check"
            trigger={
              <IconButton
                icon={ChevronDown}
                label="More ways to check"
                variant="primary"
              />
            }
          />
        </ButtonGroup>
      </PageActions>
    );
  }
  return (
    <>
      <PageSummary>
        {plans && updatesSummary(listed.map((row) => row.plan))}
      </PageSummary>
      <LoadProblem
        available={plans !== null}
        error={updates.error}
        onRetry={updates.reload}
        what="update lists"
      >
        {!opened && updates.checkProblem && (
          <div className="pageNotice">
            <CheckProblem updates={updates} />
          </div>
        )}
        {updates.checks.length > 0 && (
          <div className="pageNotice autoOutcomes">
            {updates.checks.map((check) => (
              <JobOutcome
                jobId={check.jobId}
                key={check.jobId}
                label={check.label}
                onDismiss={() => updates.dismissCheck(check.jobId)}
                onFinished={(targets) => updates.checkFinished(check, targets)}
                targetCount={check.targetCount}
              />
            ))}
          </div>
        )}
        <ConsoleDataGrid
          actions={bulkActions}
          columns={columns(name)}
          defaultColumnVisibility={{ provider: false }}
          defaultSorting={[{ desc: true, id: "updates" }]}
          empty={
            <NoServers
              filtered={
                filter === "all"
                  ? null
                  : {
                      onShowAll: () => setTab(null),
                      title: EMPTY_FILTER[filter],
                    }
              }
            />
          }
          fill
          getRowId={(row) => row.server.id}
          itemLabel="servers"
          loading={plans === null}
          onOpenRow={(row) => open(row.server.id)}
          pageResetKey={filter}
          rowActions={[
            {
              disabled: ([row]) =>
                !!denied || updates.starting || !checkable(row),
              description: ([row]) =>
                denied ??
                checkBlocked(row) ??
                (checkable(row) ? "" : "Wait for the current job to finish"),
              hidden: (chosen) => chosen.length !== 1,
              label: "Check for updates",
              onSelect: (chosen) =>
                void updates.check(chosen.filter(checkable), true),
            },
            {
              hidden: (chosen) => chosen.length !== 1,
              label: "Open server",
              onSelect: ([row]) =>
                go("Fleet", "instance_detail", { item: row.server.id }),
              separatorBefore: true,
            },
          ]}
          rowHref={(row) =>
            href("Automation", "os_updates", { tab: row.server.id })
          }
          renderMatchingActions={renderActions}
          rows={displayed}
          searchPlaceholder="Filter by server, system or package"
          storageKey="vpsman.automation.osUpdates"
          title="OS updates"
          toolbarActions={
            <Segmented
              label="Show"
              onChange={(value) => setTab(value === "all" ? null : value)}
              options={FILTERS.map((value) => ({
                count: value === "all" ? undefined : counts[value] || undefined,
                label: FILTER_LABELS[value],
                value,
              }))}
              value={filter}
            />
          }
        />
        <ServerUpdatesSheet
          onInstall={(row) => showInstall([row])}
          id={openId}
          loading={plans === null}
          next={next}
          onClose={() => open(null)}
          onOpen={open}
          problem={
            opened && updates.checkProblem && <CheckProblem updates={updates} />
          }
          row={opened}
          updates={updates}
        />
      </LoadProblem>
      {review && (
        <InstallReview
          selection={review}
          onClose={() => setReview(null)}
          onInstalled={opened ? updates.followInstall : undefined}
        />
      )}
    </>
  );
}

const FILTER_LABELS: Record<Filter, string> = {
  all: "All",
  attention: "Needs attention",
  restart: "Restart needed",
  unchecked: "Not checked",
  updates: "With updates",
};

const EMPTY_FILTER: Record<Exclude<Filter, "all">, string> = {
  attention: "Nothing needs attention",
  restart: "No server needs a restart",
  unchecked: "Every server has been checked",
  updates: "No server has updates",
};

function inFilter({ plan, state }: Row, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "attention":
      return updatesNeedAttention(state);
    case "restart":
      return plan.reboot_required_before === true;
    case "unchecked":
      return state.code === "unchecked";
    case "updates":
      return plan.packages.length > 0 || plan.truncated;
  }
}

function CheckProblem({
  updates,
}: {
  updates: ReturnType<typeof usePackageUpdates>;
}) {
  const { checkProblem, dismissCheckProblem } = updates;
  if (!checkProblem) return null;
  return (
    <Notice
      action={
        <Button onClick={checkProblem.retry} size="sm">
          Try again
        </Button>
      }
      onDismiss={dismissCheckProblem}
      title="The check could not be started"
      tone="bad"
    >
      {checkProblem.text}
    </Notice>
  );
}

function columns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<Row>[] {
  return [
    {
      cell: (row) => name(row.server.id),
      header: "Server",
      id: "server",
      searchValue: ({ server }) =>
        `${name(server.id)} ${server.display_name} ${server.id} ${server.tags.join(" ")}`,
      sortValue: ({ server }) => name(server.id).toLowerCase(),
      width: "fit",
    },
    {
      cell: ({ state }) => <UpdatesValue state={state} />,
      header: "Updates",
      id: "updates",
      mobileState: true,
      searchValue: ({ plan, state }) =>
        `${state.label} ${plan.packages.map((item) => item.name).join(" ")}`,
      sortValue: ({ plan, state }) => updatesRank(plan, state),
      width: "fit",
    },
    {
      cell: ({ plan }) =>
        plan.reboot_required_before ? (
          <Status tone="warn">Needed</Status>
        ) : (
          <span className="muted">
            {plan.reboot_required_before === false ? "No" : "–"}
          </span>
        ),
      header: "Restart",
      id: "restart",
      sortValue: ({ plan }) =>
        plan.reboot_required_before === null
          ? -1
          : Number(plan.reboot_required_before),
      width: "fit",
    },
    {
      cell: ({ plan }) => systemLabel(plan) ?? <span className="muted">–</span>,
      header: "System",
      id: "system",
      sortValue: ({ plan }) => systemLabel(plan) ?? "",
      width: "fit",
    },
    {
      cell: ({ plan }) =>
        providerLabel(plan.capability?.provider) ?? (
          <span className="muted">–</span>
        ),
      header: "Package manager",
      id: "provider",
      sortValue: ({ plan }) => providerLabel(plan.capability?.provider) ?? "",
      width: "fit",
    },
    {
      cell: (row) => {
        const away = checkBlocked(row);
        return (
          <>
            <Time value={row.plan.observed_at} />
            {away && <span className="muted"> {away.toLowerCase()}</span>}
          </>
        );
      },
      header: "Checked",
      id: "checked",
      searchValue: (row) => checkBlocked(row) ?? "online",
      sortValue: ({ plan }) =>
        plan.observed_at ? Date.parse(plan.observed_at) : 0,
      width: "grow",
    },
  ];
}

/** Color only for what is going on or wrong; the rest is plain text. */
function UpdatesValue({ state }: { state: UpdatesState }) {
  if (state.tone) {
    return (
      <Status
        detail={state.detail}
        pulse={state.tone === "info"}
        tone={state.tone}
      >
        {state.label}
      </Status>
    );
  }
  return state.code === "updates" ? (
    <>{state.label}</>
  ) : (
    <span className="muted">{state.label}</span>
  );
}
