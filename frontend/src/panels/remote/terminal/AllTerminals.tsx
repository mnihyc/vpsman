import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useMediaQuery } from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation } from "../../../console/navigation";
import { useListMemory } from "../../../listMemory";
import { Button, Popover, Segmented } from "../../../ui/controls";
import { Empty, LoadingRows } from "../../../ui/display";
import { Disclosure, PageActions } from "../../../ui/page";
import { remotePermissionsOf } from "../access";
import { useRemoteBackground } from "../background";
import { ServerChooser } from "../ServerChooser";
import { ToolNotice } from "../ToolNotices";
import {
  optionsText,
  readTerminalOptions,
  rememberTerminalOptions,
  terminalOptionProblems,
  type TerminalOptions,
} from "./launchOptions";
import { TerminalOptionFields } from "./NewTerminalSheet";
import {
  isOpenTerminal,
  terminalCommandText,
  terminalKey,
} from "./sessionModel";
import { TerminalList } from "./TerminalList";
import { useCloseTerminal } from "./useCloseTerminal";
import { useTerminalSessions } from "./useTerminals";

/** Terminals of every server, and beside them the way to a new one. */
export function AllTerminals() {
  const { dashboard, scope } = useConsole();
  const { go } = useNavigation();
  const { shells } = useRemoteBackground();
  const { error, loading, sessions } = useTerminalSessions(null);
  const closeTerminal = useCloseTerminal();
  const [view, setView] = useListMemory<"open" | "past">(
    "terminals:view",
    "open",
  );
  const [choosing, setChoosing] = useState(false);
  // From here on the servers fit beside the list.
  const wide = useMediaQuery("(min-width: 1200px)");
  const past = view === "past";
  const { operate, readTerminals } = remotePermissionsOf(dashboard.operator);
  const inScope = useMemo(() => {
    const servers = new Set(scope.agents.map((server) => server.id));
    return sessions.filter((session) => servers.has(session.client_id));
  }, [scope.agents, sessions]);
  const open = inScope.filter(isOpenTerminal);
  const ended = inScope.filter((session) => !isOpenTerminal(session));
  const countOf = (rows: readonly unknown[]) =>
    error || loading || dashboard.terminalSessionsTruncated
      ? undefined
      : rows.length;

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
  const list = (
    <div className="fill">
      {error && (
        <ToolNotice
          action={
            <Button
              onClick={() => void dashboard.loadTerminalSessions()}
              size="sm"
            >
              Try again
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
              {operate && "Choose a server to open one."}
            </Empty>
          )
        }
        loading={loading && sessions.length === 0}
        onClose={
          operate && !past
            ? (session) =>
                void (async () => {
                  const title = terminalCommandText(session);
                  if (await closeTerminal(session, title)) {
                    shells.forget(terminalKey(session));
                  }
                })()
            : undefined
        }
        onOpen={(session) => {
          const { client_id: clientId } = session;
          shells.bringToFront(clientId, terminalKey(session));
          if (past || !operate) shells.read(session);
          go("Remote Operations", "terminal", { item: clientId });
        }}
        past={past}
        sessions={past ? ended : open}
        title={past ? "Past terminals" : "Open terminals"}
        toolbar={
          <Segmented
            label="Show"
            onChange={setView}
            options={[
              { count: countOf(open), label: "Open", value: "open" },
              { count: countOf(ended), label: "Past", value: "past" },
            ]}
            value={view}
          />
        }
        truncated={dashboard.terminalSessionsTruncated}
      />
    </div>
  );
  if (!operate) return list;
  if (wide) {
    return (
      <div className="fill remPanes">
        <NewTerminalPane onChoose={openOn} />
        {list}
      </div>
    );
  }
  return (
    <>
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
      {list}
    </>
  );
}

/** A click on a server opens a terminal there, in the way set below. */
function NewTerminalPane({
  onChoose,
}: {
  onChoose: (clientId: string | null) => void;
}) {
  const [options, setOptions] = useState(readTerminalOptions);
  const [tried, setTried] = useState(false);
  const usable = (wanted: TerminalOptions) =>
    Object.keys(terminalOptionProblems(wanted)).length === 0;
  return (
    <section aria-label="New terminal" className="remPane">
      <h2>New terminal on</h2>
      <ServerChooser
        chosen={null}
        onChoose={(clientId) => {
          setTried(true);
          if (usable(options)) onChoose(clientId);
        }}
      />
      <Disclosure
        daily="terminal.options"
        label="How it starts"
        needed={tried && !usable(options)}
        summary={optionsText(options)}
      >
        <div className="remPaneFields">
          <TerminalOptionFields
            onChange={(next) => {
              setOptions(next);
              if (usable(next)) rememberTerminalOptions(next);
            }}
            options={options}
            tried={tried}
          />
        </div>
      </Disclosure>
    </section>
  );
}
