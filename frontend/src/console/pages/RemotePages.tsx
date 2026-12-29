import { ExternalLink } from "lucide-react";
import { useEffect, type ComponentType } from "react";
import {
  chooseServer,
  chosenServer,
} from "../../panels/remote/chosenServer";
import { ServerFiles } from "../../panels/remote/files/ServerFiles";
import { ManyFilesPage } from "../../panels/remote/many/ManyFilesPage";
import { pageUrl, readPageParam } from "../../panels/remote/pageParam";
import {
  AllManagedProcesses,
  ServerProcesses,
} from "../../panels/remote/processes/ServerProcesses";
import {
  ServerChooser,
  ServerSwitcher,
} from "../../panels/remote/ServerChooser";
import { ServerServices } from "../../panels/remote/services/ServerServices";
import { ServerStorage } from "../../panels/remote/storage/ServerStorage";
import { AllTerminals } from "../../panels/remote/terminal/AllTerminals";
import { ServerTerminal } from "../../panels/remote/terminal/ServerTerminal";
import { TransfersPage } from "../../panels/remote/transfers/TransfersPage";
import { replaceHistoryEntry } from "../../historyEntryState";
import { followInApp, LinkButton } from "../../ui/controls";
import { Empty, LoadingRows } from "../../ui/display";
import { PageActions } from "../../ui/page";
import "../../ui/pages/remote.css";
import { useConsole } from "../ConsoleContext";
import { useNavigation, useServers } from "../navigation";
import { NoServers } from "../NoServers";

type Tool = {
  /** What to show before a server is chosen, for tools that have such a view. */
  All?: ComponentType;
  One: ComponentType<{ clientId: string }>;
  /** Address parameters of links made up to v0.5.44. */
  former?: { server: string; views: Record<string, Record<string, string>> };
};

const TOOLS: Record<string, Tool> = {
  files: { One: ServerFiles },
  processes: {
    All: AllManagedProcesses,
    One: ServerProcesses,
    former: {
      server: "process_client",
      views: { process_mode: { managed: "managed" } },
    },
  },
  services: {
    One: ServerServices,
    former: { server: "service_client", views: {} },
  },
  storage: {
    One: ServerStorage,
    former: {
      server: "storage_client",
      views: { storage_view: { mounts: "mounts" } },
    },
  },
  terminal: { All: AllTerminals, One: ServerTerminal },
};

export default function RemotePages() {
  const { route } = useNavigation();
  // These two are about no single server.
  if (route.subpage === "transfers") return <TransfersPage />;
  if (route.subpage === "bulk_files") return <ManyFilesPage />;
  return (
    <ToolPage
      key={route.subpage}
      subpage={route.subpage}
      tool={TOOLS[route.subpage]}
    />
  );
}

/** One tool for the chosen server, behind the switcher in the page header. */
function ToolPage({ subpage, tool }: { subpage: string; tool: Tool }) {
  const { All, One } = tool;
  const { dashboard } = useConsole();
  const { go, openServer, route, serverHref } = useNavigation();
  const { byId } = useServers();
  const { item } = route;
  const formerServer = tool.former ? readPageParam(tool.former.server) : null;
  const wanted = item ?? formerServer ?? chosenServer();

  useEffect(() => {
    if (item || !wanted) return;
    // Read before the address changes: old links name the view beside it.
    const view = formerView(tool);
    go("Remote Operations", subpage, { force: true, item: wanted, replace: true });
    if (view) replaceHistoryEntry(pageUrl(view));
  }, [go, item, subpage, tool, wanted]);
  useEffect(() => {
    if (item) chooseServer(item);
  }, [item]);

  function choose(clientId: string | null) {
    chooseServer(clientId);
    go("Remote Operations", subpage, { item: clientId });
  }

  const known = item !== null && byId.has(item);
  const loading = !dashboard.fleetCoreEvidenceAvailable && byId.size === 0;
  return (
    <>
      <PageActions>
        {item && known && (
          <LinkButton
            href={serverHref(item)}
            icon={ExternalLink}
            onClick={(event) => followInApp(event, () => openServer(item))}
            variant="quiet"
          >
            Server page
          </LinkButton>
        )}
        <ServerSwitcher
          allowAll={All !== undefined}
          clientId={item}
          onChoose={choose}
        />
      </PageActions>
      {item && known ? (
        <One clientId={item} key={item} />
      ) : loading || (wanted && !item) ? (
        <LoadingRows label="Loading servers" />
      ) : item ? (
        <Empty title="This server is no longer in the inventory">
          Choose another one in the header.
        </Empty>
      ) : All ? (
        <All />
      ) : byId.size === 0 ? (
        <NoServers />
      ) : (
        <div className="remChoose">
          <h2>Choose a server</h2>
          <ServerChooser chosen={null} onChoose={choose} />
        </div>
      )}
    </>
  );
}

/** The view an old link asked for, in the words of today's address. */
function formerView(tool: Tool): Record<string, string> | null {
  for (const [name, values] of Object.entries(tool.former?.views ?? {})) {
    const value = readPageParam(name);
    if (value && values[value]) return { view: values[value] };
  }
  return null;
}
