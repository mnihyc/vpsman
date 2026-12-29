import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, useServers } from "../../console/navigation";
import {
  canFetchLists,
  checkBlocked,
  installBlocked,
  providerLabel,
  systemLabel,
  updateCount,
  type ServerUpdates,
  type UpdatesState,
} from "../../osUpdates/packagePlans";
import type { HostPackageUpdateRecord } from "../../types";
import {
  Button,
  ButtonGroup,
  HelpTip,
  IconButton,
  Menu,
} from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { RecentRuns } from "./RecentRuns";
import type { PackageUpdates, UpdateInstall } from "./usePackageUpdates";

const STILL_LOCKED =
  "Nothing was installed, because the console is still locked.";
/** Names in the question before the rest becomes a number. */
const NAMES_SHOWN = 12;
/** 32-bit packages beside the usual ones: the same name is listed twice. */
const FOREIGN = /^(armhf|i386|i686)$/;

type Row = ServerUpdates & { state: UpdatesState };

/** The updates of one server: read them, install them, go on to the next. */
export function ServerUpdatesSheet({
  id,
  loading,
  next,
  onClose,
  onOpen,
  problem,
  row,
  updates,
}: {
  /** The server named in the address; null keeps the sheet closed. */
  id: string | null;
  loading: boolean;
  /** Where to go on, or null when no other server can be updated. */
  next: ServerUpdates | null;
  onClose: () => void;
  onOpen: (clientId: string) => void;
  problem: ReactNode;
  row: Row | null;
  updates: PackageUpdates;
}) {
  const { name } = useServers();
  const install = useInstallQuestion(updates);
  const installing = row?.state.code === "installing";
  const blocked = row && installBlocked(row);
  const canInstall = row !== null && blocked === null && !installing;
  return (
    <Sheet
      actions={row && <CheckButtons row={row} updates={updates} />}
      description={row && <ListAge row={row} />}
      footer={
        row &&
        (next !== null || row.plan.packages.length > 0) && (
          <>
            {next && (
              <span className="autoNext">
                Next: {name(next.server.id)},{" "}
                {updateCount(next.plan.packages.length)}
              </span>
            )}
            {next && (
              <Button
                onClick={() => onOpen(next.server.id)}
                variant={canInstall ? "default" : "primary"}
              >
                Next server
              </Button>
            )}
            {row.plan.packages.length > 0 && (
              <Button
                disabledReason={
                  installing ? "The installation is still running" : blocked
                }
                onClick={() => install(row)}
                variant={canInstall ? "primary" : "default"}
              >
                Install {updateCount(row.plan.packages.length)}
              </Button>
            )}
          </>
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={id ? name(id) : "Server"}
    >
      {row ? (
        <div className="autoSheet">
          {problem}
          <InstallResult install={updates.installs.get(row.server.id)} />
          <CurrentState row={row} />
          {row.plan.packages.length > 0 && <Packages row={row} />}
          <section>
            <h3>Recent jobs</h3>
            <RecentRuns
              empty="No check and no installation yet."
              key={row.server.id}
              query={`type in [package_update_apply, package_update_plan] && target = "${row.server.id}"`}
              showType
            />
          </section>
          <ListDetails row={row} />
        </div>
      ) : loading ? (
        <LoadingRows label="Loading the updates" rows={4} />
      ) : (
        <Empty title="This server is not in the inventory">
          It was deleted, or you may not see it.
        </Empty>
      )}
    </Sheet>
  );
}

/** "Ubuntu 22.04, checked 2 h ago with new package lists" */
function ListAge({ row: { plan } }: { row: Row }) {
  const system = systemLabel(plan);
  if (!plan.observed_at) return <>Not checked yet</>;
  return (
    <>
      {system && `${system}, `}
      {system ? "checked" : "Checked"} <Time value={plan.observed_at} />
      {plan.metadata_refreshed
        ? " with new package lists"
        : " with the package lists it had"}
    </>
  );
}

function CheckButtons({ row, updates }: { row: Row; updates: PackageUpdates }) {
  const blocked = checkBlocked(row);
  const reason =
    row.state.code === "installing"
      ? "Wait until the installation has ended"
      : blocked;
  const check = (
    <Button
      busy={updates.starting || row.state.code === "checking"}
      disabledReason={reason}
      onClick={() => void updates.check([row], true)}
    >
      Check again
    </Button>
  );
  if (!canFetchLists(row)) return check;
  return (
    <ButtonGroup label="Check again">
      {check}
      <Menu
        items={[
          {
            description: "Faster, and needs no unlock",
            disabledReason: reason,
            label: "Check without new package lists",
            onSelect: () => void updates.check([row], false),
          },
        ]}
        label="More ways to check"
        trigger={
          <IconButton
            icon={ChevronDown}
            label="More ways to check"
            variant="default"
          />
        }
      />
    </ButtonGroup>
  );
}

/** What the last installation started here has done. */
function InstallResult({ install }: { install: UpdateInstall | undefined }) {
  if (!install) return null;
  const job = <JobLink id={install.jobId}>Open job</JobLink>;
  if (install.running) {
    return (
      <Notice action={job} title="Installing" tone="info">
        You can go on to the next server or leave this page.
      </Notice>
    );
  }
  const { failure, recheckFailed, result } = install;
  if (failure !== null) {
    return (
      <Notice action={job} title="The updates were not installed" tone="bad">
        {failure}.
      </Notice>
    );
  }
  return (
    <Notice
      action={job}
      title={`${updateCount(result?.applied_package_count ?? 0)} installed`}
      tone={recheckFailed ? "warn" : "ok"}
    >
      {recheckFailed &&
        "The new list could not be read. Check again before installing more."}
    </Notice>
  );
}

function CurrentState({ row }: { row: Row }) {
  const { openRun } = useConsole();
  const { plan, state } = row;
  const away = checkBlocked(row);
  const caveat =
    plan.capability?.status === "supported" && !canFetchLists(row)
      ? plan.capability.reason
      : null;
  return (
    <div className="autoStatus">
      <span className="autoStatusLine">
        {state.tone ? (
          <Status pulse={state.tone === "info"} tone={state.tone}>
            <strong>{state.label}</strong>
          </Status>
        ) : (
          <strong>{state.label}</strong>
        )}
        {plan.reboot_required_before && (
          <Status tone="warn">Restart needed</Status>
        )}
        {away && <span className="muted">{away}</span>}
      </span>
      {state.detail && <p>{state.detail}</p>}
      {plan.reboot_required_before && (
        <p>
          Installed updates take effect after a restart. The console never
          restarts a server by itself.{" "}
          <Button
            onClick={() =>
              openRun({
                operation: {
                  argv: ["systemctl", "reboot"],
                  pty: false,
                  type: "shell",
                },
                selectorExpression: `id:${row.server.id}`,
                fixedClientIds: [row.server.id],
              })
            }
            size="sm"
            variant="link"
          >
            Prepare a restart
          </Button>
        </p>
      )}
      {caveat && (
        <p>
          Checks here use the package lists the server already has.
          <HelpTip label="Why no new package lists">{caveat}</HelpTip>
        </p>
      )}
    </div>
  );
}

function Packages({ row }: { row: Row }) {
  return (
    <div className="autoBleed">
      <ConsoleDataGrid
        columns={PACKAGE_COLUMNS}
        defaultSorting={[{ desc: false, id: "name" }]}
        getRowId={(item) => `${item.name}:${item.architecture ?? ""}`}
        itemLabel="packages"
        key={row.server.id}
        rows={row.plan.packages}
        rowsTruncated={row.plan.truncated}
        searchPlaceholder="Filter packages"
        storageKey="vpsman.automation.osUpdates.packages"
        title="Packages with updates"
      />
    </div>
  );
}

const PACKAGE_COLUMNS: ConsoleDataGridColumn<HostPackageUpdateRecord>[] = [
  {
    cell: (item) => (
      <>
        {item.name}
        {item.architecture && FOREIGN.test(item.architecture) && (
          <span className="muted"> {item.architecture}</span>
        )}
      </>
    ),
    header: "Package",
    id: "name",
    searchValue: (item) => `${item.name} ${item.architecture ?? ""}`,
    sortValue: (item) => item.name,
    width: "fit",
  },
  {
    cell: (item) => <code>{item.current_version ?? "not installed"}</code>,
    header: "Installed",
    id: "current",
    minSize: 110,
    size: 190,
    sortValue: (item) => item.current_version ?? "",
    width: "grow",
  },
  {
    cell: (item) => <code>{item.candidate_version}</code>,
    header: "New version",
    id: "candidate",
    minSize: 110,
    size: 190,
    sortValue: (item) => item.candidate_version,
    width: "grow",
  },
  {
    cell: (item) => item.repository ?? <span className="muted">–</span>,
    header: "From",
    hideBelow: 560,
    id: "repository",
    sortValue: (item) => item.repository ?? "",
    width: "fit",
  },
];

function ListDetails({ row }: { row: Row }) {
  const { plan } = row;
  return (
    <LazyDetails>
      {() => (
        <Facts
          items={[
            {
              label: "Package manager",
              value: providerLabel(plan.capability?.provider) ?? "Not detected",
            },
            plan.capability?.reason
              ? { label: "Its limits", value: plan.capability.reason }
              : null,
            plan.source_job_id
              ? {
                  label: "Checked by",
                  value: <JobLink id={plan.source_job_id} />,
                }
              : null,
            plan.plan_hash
              ? {
                  label: "List hash",
                  value: <CopyValue label="list hash" value={plan.plan_hash} />,
                }
              : null,
            plan.evidence_error
              ? { label: "Error", value: <code>{plan.evidence_error}</code> }
              : null,
          ]}
        />
      )}
    </LazyDetails>
  );
}

/** Installing is reviewed: it changes a live server and cannot be undone. */
function useInstallQuestion(updates: PackageUpdates) {
  const confirm = useConfirm();
  const { name } = useServers();
  return (row: ServerUpdates) => {
    const job = updates.prepareInstall(row);
    const { packages } = row.plan;
    const names = [...new Set(packages.map((item) => item.name))];
    const what = updateCount(packages.length);
    void confirm({
      children: (
        <>
          <p className="autoPackageNames">
            {names.slice(0, NAMES_SHOWN).join(", ")}
            {names.length > NAMES_SHOWN &&
              ` and ${names.length - NAMES_SHOWN} more`}
          </p>
          <LazyDetails>
            {() => (
              <RequestDetails
                facts={[
                  {
                    label: "Package manager",
                    value: providerLabel(row.plan.capability?.provider),
                  },
                  {
                    label: "Time limit",
                    value: `${Math.round(job.max_timeout_secs / 60)} min`,
                  },
                ]}
                operation={job.operation}
              />
            )}
          </LazyDetails>
        </>
      ),
      confirmLabel: `Install ${what}`,
      detail:
        "The server compares its list with this one first and installs nothing if they differ. It is not restarted, even if the updates need it.",
      run: async () => {
        if (!(await updates.install(row, job))) throw new Error(STILL_LOCKED);
      },
      title: `Install ${what} on ${name(row.server.id)}?`,
      tone: "warning",
    });
  };
}
