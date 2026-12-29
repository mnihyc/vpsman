import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation } from "../../../console/navigation";
import { Button, Popover, Segmented } from "../../../ui/controls";
import { Empty, LoadingRows } from "../../../ui/display";
import { PageActions } from "../../../ui/page";
import { remotePermissionsOf } from "../access";
import { useRemoteBackground } from "../background";
import { usePageParam } from "../pageParam";
import { ServerChooser } from "../ServerChooser";
import { ToolNotice } from "../ToolNotices";
import { isOpenTerminal, terminalKey } from "./sessionModel";
import { TerminalList } from "./TerminalList";
import { useTerminalSessions } from "./useTerminals";

/** Terminals of every server, and the way to a new one. */
export function AllTerminals() {
  const { dashboard, scope } = useConsole();
  const { go } = useNavigation();
  const { shells } = useRemoteBackground();
  const { error, loading, sessions } = useTerminalSessions(null);
  const [view, setView] = usePageParam("view");
  const [choosing, setChoosing] = useState(false);
  const past = view === "past";
  const { operate, readTerminals } = remotePermissionsOf(dashboard.operator);
  const inScope = useMemo(() => {
    const servers = new Set(scope.agents.map((server) => server.id));
    return sessions.filter((session) => servers.has(session.client_id));
  }, [scope.agents, sessions]);
  const open = inScope.filter(isOpenTerminal);
  const rows = past
    ? inScope.filter((session) => !isOpenTerminal(session))
    : open;

  function openOn(clientId: string | null) {
    if (!clientId) return;
    setChoosing(false);
    shells.requestStart({ clientId, directory: null });
    go("Remote Operations", "terminal", { item: clientId });
  }

  if (!dashboard.operator) return <LoadingRows label="Loading terminals" />;
  if (!readTerminals) {
    return (
      <Empty title="Your account may not use terminals">
        An administrator can allow it under Settings, Team.
      </Empty>
    );
  }
  return (
    <div className="fill">
      {operate && (
        <PageActions>
          <Popover
            align="end"
            className="remChooserPopover"
            label="Open a terminal on"
            onOpenChange={setChoosing}
            open={choosing}
            trigger={
              <Button icon={Plus} variant="primary">
                New terminal
              </Button>
            }
          >
            <ServerChooser chosen={null} onChoose={openOn} />
          </Popover>
        </PageActions>
      )}
      {error && (
        <ToolNotice
          action={
            <Button
              onClick={() => void dashboard.loadTerminalSessions()}
              size="sm"
            >
              Retry
            </Button>
          }
          title="Could not load the terminals"
          tone="bad"
        >
          {error}
        </ToolNotice>
      )}
      <TerminalList
        allServers
        empty={
          // The notice above says why there are none.
          error ? null : past ? (
            <Empty title="No past terminals" />
          ) : (
            <Empty title="No terminal is open">
              {operate && "Choose New terminal, or a server at the top."}
            </Empty>
          )
        }
        loading={loading && sessions.length === 0}
        onOpen={(session) => {
          const { client_id: clientId } = session;
          shells.bringToFront(clientId, terminalKey(session));
          if (past || !operate) shells.read(session);
          go("Remote Operations", "terminal", { item: clientId });
        }}
        past={past}
        sessions={rows}
        title={past ? "Past terminals" : "Open terminals"}
        toolbar={
          <Segmented
            label="Show"
            onChange={(next) => setView(next === "past" ? next : null)}
            options={[
              {
                count:
                  error || loading || dashboard.terminalSessionsTruncated
                    ? undefined
                    : open.length,
                label: "Open",
                value: "open",
              },
              { label: "Past", value: "past" },
            ]}
            value={past ? "past" : "open"}
          />
        }
        truncated={dashboard.terminalSessionsTruncated}
      />
    </div>
  );
}
