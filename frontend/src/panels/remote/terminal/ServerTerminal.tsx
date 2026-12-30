import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { loadTerminal } from "../remoteApi";
import { JobLink, useNavigation } from "../../../console/navigation";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { tokenColor, useResolvedTheme } from "../../../ui/appearance";
import { Button, type MenuItem } from "../../../ui/controls";
import { Empty, LoadingRows, toast, useCopy } from "../../../ui/display";
import { PageFill } from "../../../ui/page";
import { useServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import { usePageParam } from "../pageParam";
import { saveTextFile } from "../text";
import { ToolNotice } from "../ToolNotices";
import { WaitingReason } from "../WaitingNote";
import { useWaitingJobs } from "../waitingJobs";
import { useFullWindow } from "./fullWindow";
import {
  optionsSummary,
  readTerminalOptions,
  rememberTerminalOptions,
  type TerminalOptions,
} from "./launchOptions";
import { NewTerminalSheet } from "./NewTerminalSheet";
import {
  isForeignTerminal,
  isOpenTerminal,
  pastTerminals,
  terminalCommandText,
  terminalKey,
  transcriptFileName,
} from "./sessionModel";
import { shellSource } from "./shellHost";
import { TerminalDetails } from "./TerminalDetails";
import { TerminalList } from "./TerminalList";
import { sizeThatFits, type TerminalLook } from "./terminalLook";
import { TerminalFind, TerminalKeys, TerminalPane } from "./TerminalPane";
import { TerminalStatusLine } from "./TerminalStatusLine";
import { terminalTabs, type TerminalTab } from "./terminalTabs";
import { TERMINAL_PANEL_ID, TerminalTabStrip } from "./TerminalTabStrip";
import type { TerminalView } from "./terminalView";
import {
  useTerminalOwners,
  useTerminalSessions,
  useTerminalSnapshot,
} from "./useTerminals";

/** The shells of one server, as tabs that keep running on every other page. */
export function ServerTerminal({ clientId }: { clientId: string }) {
  const { route } = useNavigation();
  const sessionId =
    route.view === "Remote Operations" && route.subpage === "terminal"
      ? route.tab
      : null;
  return sessionId ? (
    <LinkedTerminal clientId={clientId} sessionId={sessionId} key={sessionId} />
  ) : (
    <Workspace clientId={clientId} />
  );
}

/** Resolve an audit link before mounting the live workspace. Falling back to
 * the first tab could otherwise connect to an unrelated shell. */
function LinkedTerminal({
  clientId,
  sessionId,
}: {
  clientId: string;
  sessionId: string;
}) {
  const { dashboard } = useConsole();
  const { shells } = useRemoteBackground();
  const { setTab } = useNavigation();
  const [problem, setProblem] = useState<string | null>(null);
  const { readTerminals } = useServerAccess(clientId);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!readTerminals) return;
    setProblem(null);
    let active = true;
    void loadTerminal(dashboard.apiToken, clientId, sessionId)
      .then((record) => {
        if (!active) return;
        if (!record) {
          setProblem("This terminal is no longer available.");
          return;
        }
        shells.read(record);
        setTab(null, { replace: true });
      })
      .catch(() => {
        if (active) setProblem("The terminal could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [
    clientId,
    dashboard.apiToken,
    readTerminals,
    sessionId,
    setTab,
    shells,
    attempt,
  ]);
  if (!dashboard.operator) return <LoadingRows label="Opening this terminal" />;
  if (!readTerminals)
    return <Empty title="Your account may not read terminals" />;
  return problem ? (
    <Empty
      title={problem}
      actions={<Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}
    />
  ) : (
    <LoadingRows label="Opening this terminal" />
  );
}

function Workspace({ clientId }: { clientId: string }) {
  const { dashboard, privilege } = useConsole();
  const access = useServerAccess(clientId);
  const confirm = useConfirm();
  const { shells } = useRemoteBackground();
  const held = useSyncExternalStore(shells.subscribe, shells.getSnapshot);
  const { error, loading, sessions } = useTerminalSessions(clientId);
  const { isMine, known } = useTerminalOwners(sessions);
  const tabs = useMemo(
    () => terminalTabs(clientId, held, sessions, isMine),
    [clientId, held, isMine, sessions],
  );

  const [page, setPage] = usePageParam("view");
  const past = page === "past";
  const [chosen, setChosen] = useState(() => shells.lastInFront(clientId));
  const active =
    tabs.find((tab) => tab.key === chosen) ??
    tabs.find((tab) => tab.record && isOpenTerminal(tab.record)) ??
    tabs[0] ??
    null;
  const shell = active?.shell ?? null;
  const snapshot = useTerminalSnapshot(shell && shellSource(shell));
  const waitingJob = useWaitingJobs().get(shell?.jobId ?? "");

  const [options, setOptions] = useState(readTerminalOptions);
  const [choosingOptions, setChoosingOptions] = useState(false);
  const [details, setDetails] = useState<TerminalSessionRecord | null>(null);
  const [finding, setFinding] = useState(false);
  const [view, setView] = useState<TerminalView | null>(null);
  const [fullWindow, setFullWindow] = useState(false);
  const [copied, copy] = useCopy();
  const work = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const focusWhenShown = useRef(false);
  useFullWindow(work, fullWindow);

  const theme = useResolvedTheme();
  const look = useMemo<TerminalLook>(
    () => ({
      background: tokenColor("--term-bg"),
      copyOnSelect: options.copyOnSelect,
      foreground: tokenColor("--term-ink"),
      fontSize: options.fontSize,
    }),
    // The colors are read again when the theme has changed them.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `theme` is what changes them
    [options.copyOnSelect, options.fontSize, theme],
  );

  function changeOptions(next: TerminalOptions) {
    setOptions(next);
    rememberTerminalOptions(next);
  }

  function show(key: string | null) {
    setChosen(key);
    setFinding(false);
    shells.bringToFront(clientId, key);
    if (past) setPage(null);
  }

  function select(key: string, enter: boolean) {
    const tab = tabs.find((item) => item.key === key);
    show(key);
    if (tab && !tab.shell && tab.record) shells.attach(tab.record);
    focusWhenShown.current = enter;
    if (enter && key === active?.key && !past) view?.focus();
  }

  async function open(wanted: TerminalOptions) {
    const material = await privilege.ensure(
      `to open a terminal on ${access.name}`,
    );
    if (!material || !place.current) return;
    focusWhenShown.current = true;
    show(
      shells.open(
        clientId,
        wanted,
        sizeThatFits(place.current, wanted.fontSize),
        material,
      ),
    );
  }

  /** The tab beside a closed one comes to the front. */
  function forget(tab: TerminalTab) {
    const now = latest.current;
    if (tab.key === now.active?.key) {
      const index = now.tabs.findIndex((item) => item.key === tab.key);
      show((now.tabs[index + 1] ?? now.tabs[index - 1])?.key ?? null);
    }
    shells.forget(tab.key);
  }

  async function close(tab: TerminalTab) {
    const { record, shell: held, title } = tab;
    const live =
      record !== null &&
      !held?.recording &&
      isOpenTerminal(held?.stream?.getSnapshot().record ?? record);
    if (!live) {
      forget(tab);
      return;
    }
    let ended = true;
    const closed = await confirm({
      confirmLabel: "Close terminal",
      detail: `The shell on ${access.name} ends, together with everything that was started in it. To keep it running, use Disconnect instead.`,
      run: async () => {
        ended = await shells.close(record);
      },
      title: `Close "${title}"?`,
      tone: "danger",
    });
    if (!closed) return;
    toast({ title: ended ? "Terminal closed" : "It had already ended" });
    await dashboard.loadTerminalSessions();
    latest.current.forget(tab);
  }

  const latest = useRef({ active, forget, open, options, tabs });
  latest.current = { active, forget, open, options, tabs };
  // "Open terminal here", chosen on another page.
  useEffect(() => {
    const request = shells.takeStartRequest(clientId);
    if (!request) return;
    const wanted = latest.current.options;
    void latest.current.open({
      ...wanted,
      directory: request.directory ?? wanted.directory,
    });
  }, [clientId, shells]);

  // One's own terminal goes on where it was, unless it was left on purpose.
  const waiting =
    active?.record &&
    !active.shell &&
    !past &&
    access.operate &&
    !shells.wasLeft(active.key)
      ? active.record
      : null;
  useEffect(() => {
    if (waiting) shells.attach(waiting);
  }, [shells, waiting]);

  // Somebody else's terminal has no tab until it is asked for.
  const foreign =
    chosen && known && !tabs.some((tab) => tab.key === chosen)
      ? sessions.find(
          (session) =>
            terminalKey(session) === chosen && isOpenTerminal(session),
        )
      : undefined;
  useEffect(() => {
    if (foreign) shells.read(foreign);
  }, [foreign, shells]);
  // The job that would tell whose it is may be gone; then the refusal tells.
  useEffect(() => {
    if (!shell?.stream || !isForeignTerminal(snapshot?.errorCode ?? null)) {
      return;
    }
    const { record } = shell.stream.getSnapshot();
    shells.forget(shell.key);
    shells.read(record);
  }, [shell, shells, snapshot?.errorCode]);

  if (!dashboard.operator) return <LoadingRows label="Loading terminals" />;
  if (!access.readTerminals) {
    return (
      <Empty title="Your account may not use terminals">
        An administrator can allow it under Settings, Team.
      </Empty>
    );
  }

  const readOnly = sessions.filter(
    (session) => isOpenTerminal(session) && known && !isMine(session),
  );
  function readSession(session: TerminalSessionRecord) {
    shells.read(session);
    show(terminalKey(session));
  }
  const record = snapshot?.record ?? active?.record ?? null;
  const live = record !== null && isOpenTerminal(record);
  const menu: Array<MenuItem | false> = [
    record !== null && { label: "Details", onSelect: () => setDetails(record) },
    live &&
      Boolean(shell?.stream) && {
        description: "It keeps running on the server",
        label: "Disconnect",
        onSelect: () => shell && shells.detach(shell.key),
      },
    live &&
      active !== null &&
      !shell?.recording && {
        label: "Close terminal",
        onSelect: () => void close(active),
        separatorBefore: true,
        tone: "danger",
      },
  ];

  return (
    <PageFill scrollPage>
      <div
        className="remTerminal"
        data-full-window={fullWindow || undefined}
        onKeyDown={(event) => {
          // Inside the terminal, Esc belongs to the shell.
          if (
            fullWindow &&
            event.key === "Escape" &&
            !place.current?.contains(event.target as Node)
          ) {
            setFullWindow(false);
          }
        }}
        ref={work}
      >
        {!access.reachable && (
          <ToolNotice title={access.blocked} tone="warn">
            Open terminals go on when the server is back.
          </ToolNotice>
        )}
        {waitingJob && (
          <WaitingReason job={waitingJob} key={waitingJob.jobId} />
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
        <TerminalTabStrip
          active={active?.key ?? null}
          blocked={access.blocked}
          fullWindow={fullWindow}
          onChooseOptions={() => setChoosingOptions(true)}
          onClose={(tab) => void close(tab)}
          onEnter={() => view?.focus()}
          onFullWindow={() => {
            setFullWindow(!fullWindow);
            if (!fullWindow) view?.focus();
          }}
          onOpen={() => void open(options)}
          onPast={() => setPage(past ? null : "past")}
          onSelect={select}
          optionsText={optionsSummary(options)}
          past={past}
          readOnlyCount={readOnly.length}
          tabs={tabs}
        />
        {past && (
          <div className="fill">
            <TerminalList
              allServers={false}
              clientId={clientId}
              empty={
                error ? null : (
                  <Empty title="No past terminals on this server" />
                )
              }
              loading={loading && sessions.length === 0}
              past
              onOpen={readSession}
              sessions={[...readOnly, ...pastTerminals(sessions)]}
              title={
                readOnly.length
                  ? `Read-only and past terminals on ${access.name}`
                  : `Past terminals on ${access.name}`
              }
              truncated={dashboard.terminalSessionsTruncated}
            />
          </div>
        )}
        {/* Always there, so that a new shell can be given the right size. */}
        <div
          aria-describedby={`${TERMINAL_PANEL_ID}-keys`}
          aria-label={active ? `Terminal ${active.title}` : "Terminal"}
          className="remTerminalScreenArea"
          hidden={past}
          id={TERMINAL_PANEL_ID}
          ref={place}
          role="tabpanel"
        >
          <span className="srOnly" id={`${TERMINAL_PANEL_ID}-keys`}>
            Press Ctrl+Shift+Up to leave the terminal.
          </span>
          {shell && shellSource(shell) ? (
            <TerminalPane
              key={shell.key}
              look={look}
              onCopied={() => toast({ title: "Copied" })}
              onFind={() => setFinding(true)}
              onLeave={() =>
                work.current
                  ?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")
                  ?.focus()
              }
              onView={(next) => {
                setView(next);
                if (next && focusWhenShown.current) {
                  focusWhenShown.current = false;
                  next.focus();
                }
              }}
              shellKey={shell.key}
            />
          ) : shell?.failure ? (
            <Empty
              actions={
                <>
                  <Button
                    onClick={() => {
                      shells.forget(shell.key);
                      void open(shell.options ?? options);
                    }}
                    variant="primary"
                  >
                    Try again
                  </Button>
                  <Button onClick={() => setChoosingOptions(true)}>
                    Change the options
                  </Button>
                </>
              }
              title="The terminal did not open"
            >
              {shell.failure.text}{" "}
              {shell.jobId && <JobLink id={shell.jobId}>Show the job</JobLink>}
            </Empty>
          ) : active && !shell ? (
            <Empty
              actions={
                <Button
                  disabledReason={access.blocked}
                  onClick={() => select(active.key, true)}
                  variant="primary"
                >
                  Connect
                </Button>
              }
              title="Not connected"
            >
              {active.record && terminalCommandText(active.record)} keeps
              running on {access.name}.
            </Empty>
          ) : active ? null : loading || !known ? (
            <LoadingRows label="Loading terminals" rows={3} />
          ) : readOnly.length ? (
            <Empty
              title={
                readOnly.length === 1
                  ? `1 terminal is open on ${access.name}`
                  : `${readOnly.length} terminals are open on ${access.name}`
              }
              actions={
                <>
                  <Button
                    variant="primary"
                    onClick={() =>
                      readOnly.length === 1
                        ? readSession(readOnly[0])
                        : setPage("past")
                    }
                  >
                    {readOnly.length === 1
                      ? "View read-only"
                      : "Choose a terminal to read"}
                  </Button>
                  {access.operate && (
                    <Button
                      disabledReason={access.blocked}
                      onClick={() => void open(options)}
                    >
                      Open your own terminal
                    </Button>
                  )}
                </>
              }
            >
              You can read the stored output without connecting to the shell.
            </Empty>
          ) : (
            <Empty
              actions={
                <>
                  <Button
                    disabledReason={access.blocked}
                    onClick={() => void open(options)}
                    variant="primary"
                  >
                    Open terminal
                  </Button>
                  <Button
                    disabledReason={access.blocked}
                    onClick={() => setChoosingOptions(true)}
                  >
                    Change the options
                  </Button>
                </>
              }
              title={
                // Without an answer it is not known whether one is open.
                error
                  ? `Open a terminal on ${access.name}`
                  : `No terminal is open on ${access.name}`
              }
            >
              {optionsSummary(options)}
            </Empty>
          )}
          {finding && view && (
            <TerminalFind
              onClose={() => {
                setFinding(false);
                view.focus();
              }}
              view={view}
            />
          )}
        </div>
        {!past && view && live && <TerminalKeys view={view} />}
        {!past && shell && !shell.failure && (
          <TerminalStatusLine
            copied={copied}
            fontSize={options.fontSize}
            hasScreen={view !== null}
            menu={menu.filter((item): item is MenuItem => Boolean(item))}
            onCopy={() =>
              void (async () => {
                if (view) await copy(view.selection() || (await view.text()));
              })()
            }
            onFind={() => setFinding(true)}
            onFontSize={(fontSize) => changeOptions({ ...options, fontSize })}
            onOpenAgain={
              access.blocked === null
                ? () => void open(shell.options ?? options)
                : null
            }
            onReadAgain={() => {
              const latestRecord = sessions.find(
                (session) => terminalKey(session) === shell.key,
              );
              void shell.recording?.read(latestRecord);
            }}
            onSave={() =>
              void (async () => {
                if (view && record) {
                  saveTextFile(await view.text(), transcriptFileName(record));
                }
              })()
            }
            shell={shell}
            snapshot={snapshot}
          />
        )}
      </div>
      <NewTerminalSheet
        initial={options}
        onClose={() => setChoosingOptions(false)}
        onOpen={(next) => {
          setChoosingOptions(false);
          changeOptions(next);
          void open(next);
        }}
        open={choosingOptions}
        serverName={access.name}
      />
      <TerminalDetails onClose={() => setDetails(null)} record={details} />
    </PageFill>
  );
}
