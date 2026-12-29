import { Plus, Server } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui/controls";
import { Empty } from "../ui/display";
import { useConsole } from "./ConsoleContext";

/**
 * Why a page has no server to show, and the way on. The filter in the sidebar
 * and a fleet that could not be read come first; only then can the page itself
 * be the reason.
 */
export function NoServers({
  children,
  filtered,
}: {
  /** What appears here once there is a server. */
  children?: ReactNode;
  /** The page's own filter leaves none of the servers there are. */
  filtered?: { onShowAll: () => void; title: string } | null;
}) {
  const { addServer, agents, dashboard, permissions, scope } = useConsole();
  if (agents.length > 0 && scope.agents.length === 0) {
    return (
      <Empty
        actions={
          <Button onClick={scope.clearFleetView}>Show all servers</Button>
        }
        title="No server matches the filter in the sidebar"
      />
    );
  }
  if (agents.length > 0) {
    return (
      <Empty
        actions={
          filtered && (
            <Button onClick={filtered.onShowAll}>Show all servers</Button>
          )
        }
        title={filtered?.title ?? "No servers here"}
      />
    );
  }
  if (dashboard.apiError !== null) {
    return (
      <Empty
        actions={
          <Button onClick={() => void dashboard.loadFleet(true)}>
            Try again
          </Button>
        }
        icon={Server}
        title="Your servers could not be loaded"
      >
        {dashboard.apiError}
      </Empty>
    );
  }
  return (
    <Empty
      actions={
        permissions.admin && (
          <Button icon={Plus} onClick={addServer} variant="primary">
            Add your first server
          </Button>
        )
      }
      icon={Server}
      title="No servers yet"
    >
      {permissions.admin
        ? (children ??
          "Give it a name, run one command on it, and it appears here.")
        : "Ask an admin to add one, or to give you access."}
    </Empty>
  );
}
