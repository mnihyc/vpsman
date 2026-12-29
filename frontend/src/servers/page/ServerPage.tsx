import { ChevronDown, Server, SquareTerminal } from "lucide-react";
import { Suspense, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { PageBoundary } from "../../console/PageBoundary";
import { AssignKeyFlow } from "../../panels/access/AssignKeyFlow";
import { RevokeKeyDialog } from "../../panels/access/RevokeKeyDialog";
import { selectorExpressionForClientIds } from "../../searchExpression";
import type { AgentView } from "../../types";
import { Button, Menu, Tabs, type MenuItem } from "../../ui/controls";
import { CopyValue, Empty, LoadingRows, Status } from "../../ui/display";
import {
  PageActions,
  PageSummary,
  PageTabs,
  usePageHeading,
} from "../../ui/page";
import { usePageMenu } from "../actionMenus";
import { RenameDialog } from "../RenameDialog";
import { ServerOutcomes } from "../ServerOutcomes";
import type { ServerRow } from "../serverRow";
import { ServerStatus } from "../ServerStatus";
import { TagDialog } from "../TagEditor";
import { useServerAccess } from "../useServerAccess";
import { useServerActions } from "../useServerActions";
import { SERVER_TABS, serverTabOf, useServerTabs } from "./serverTabs";
import { TabContent } from "./TabContent";
import { useServerRow } from "./useServerRow";

/** One server: everything about it, and everything that can be done with it. */
export function ServerPage({ id }: { id: string }) {
  const { agents } = useConsole();
  const { href } = useNavigation();
  const { name } = useServers();
  const server = agents.find((candidate) => candidate.id === id);
  usePageHeading({
    parent: { href: href("Fleet", "instances"), label: "Servers" },
    title: name(id),
  });
  return server ? (
    <KnownServer key={id} server={server} />
  ) : (
    <UnknownServer id={id} />
  );
}

/** What is open over the page. */
type Overlay = "assign-key" | "rename" | "revoke-key" | "tags";

function KnownServer({ server }: { server: AgentView }) {
  const { id } = server;
  const { route } = useNavigation();
  const tab = serverTabOf(route.tab);
  const tabs = useServerTabs(id);
  const { cardError, pending, row } = useServerRow(server);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const close = () => setOverlay(null);
  return (
    <>
      <PageSummary>
        <span className="srvIdentity">
          {/* The overview lists what is wrong, so the state alone is enough. */}
          {tab === "overview" ? (
            <Status detail={row.state.detail} tone={row.state.tone}>
              {row.state.label}
            </Status>
          ) : (
            <ServerStatus row={row} />
          )}
          <CopyValue label="ID" value={id} />
          {server.last_ip && (
            <CopyValue label="IP address" value={server.last_ip} />
          )}
        </span>
      </PageSummary>
      <PageActions>
        <HeaderActions onOpen={setOverlay} row={row} />
      </PageActions>
      <PageTabs>
        <Tabs
          items={SERVER_TABS.map((item) => ({
            ...item,
            href: tabs.href(item.id),
          }))}
          label={row.name}
          onChange={(next) => tabs.open(next)}
          value={tab}
        />
      </PageTabs>
      <ServerOutcomes serverId={id} />
      <PageBoundary resetKey={tab}>
        <Suspense fallback={<LoadingRows label="Loading" />}>
          <TabContent
            cardError={cardError}
            key={tab}
            onAssignKey={() => setOverlay("assign-key")}
            onEditTags={() => setOverlay("tags")}
            pending={pending}
            row={row}
            tab={tab}
            tabs={tabs}
          />
        </Suspense>
      </PageBoundary>
      <TagDialog onClose={close} serverIds={overlay === "tags" ? [id] : null} />
      <RenameDialog
        onClose={close}
        server={overlay === "rename" ? server : null}
      />
      {overlay === "assign-key" && (
        <AssignKeyFlow clientId={id} onClose={close} />
      )}
      {overlay === "revoke-key" && (
        <RevokeKeyDialog clientId={id} onClose={close} />
      )}
    </>
  );
}

function HeaderActions({
  onOpen,
  row,
}: {
  onOpen: (overlay: Overlay) => void;
  row: ServerRow;
}) {
  const { openRun, permissions } = useConsole();
  const { go } = useNavigation();
  const { runReason } = useServerAccess();
  const menu = usePageMenu({
    onDeleted: () => go("Fleet", "instances", { force: true, replace: true }),
    onEditTags: () => onOpen("tags"),
    onRename: () => onOpen("rename"),
  });
  const items: MenuItem[] = menu
    .filter((action) => !action.hidden?.([row]))
    .map((action) => ({
      disabledReason: action.disabled?.([row])
        ? action.description?.([row])
        : null,
      label: action.label,
      onSelect: () => action.onSelect([row]),
      separatorBefore: action.separatorBefore,
      tone: action.tone,
    }));
  if (permissions.admin) {
    // Keys belong with the other ways to cut a server off, above "Delete".
    items.splice(items.length - 1, 0, {
      label: "Assign new key…",
      onSelect: () => onOpen("assign-key"),
      separatorBefore: true,
    });
    if (row.state.key !== "revoked") {
      items.splice(items.length - 1, 0, {
        label: "Revoke key…",
        onSelect: () => onOpen("revoke-key"),
      });
    }
  }
  return (
    <>
      <Button
        disabledReason={runReason}
        icon={SquareTerminal}
        onClick={() =>
          openRun({
            selectorExpression: selectorExpressionForClientIds([row.id]),
            fixedClientIds: [row.id],
          })
        }
      >
        Run command
      </Button>
      <Menu
        items={items}
        label={`Actions for ${row.name}`}
        trigger={<Button iconRight={ChevronDown}>Actions</Button>}
      />
    </>
  );
}

/** Decides only once the inventory was read, so a reload does not cry wolf. */
function UnknownServer({ id }: { id: string }) {
  const { dashboard } = useConsole();
  const { outcomes } = useServerActions();
  const { apiError, fleetCoreEvidenceAvailable } = dashboard;
  if (!fleetCoreEvidenceAvailable && !apiError) {
    return <LoadingRows label="Loading the server" />;
  }
  if (!fleetCoreEvidenceAvailable) {
    return (
      <Empty
        actions={
          <Button onClick={() => void dashboard.loadFleet(true)}>
            Try again
          </Button>
        }
        title="The server could not be loaded"
      >
        {apiError}
      </Empty>
    );
  }
  return (
    <>
      {outcomes.length > 0 && <ServerOutcomes serverId={id} />}
      <Empty
        actions={
          <>
            <RouteButton subpage="events" tab={`server:${id}`} view="Audit">
              What happened to it
            </RouteButton>
            <RouteButton subpage="instances" variant="primary" view="Fleet">
              All servers
            </RouteButton>
          </>
        }
        icon={Server}
        title={`There is no server with the ID ${id}`}
      >
        It was deleted, or the link is wrong.
      </Empty>
    </>
  );
}
