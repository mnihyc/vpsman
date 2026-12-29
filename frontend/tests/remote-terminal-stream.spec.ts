import { expect, test } from "@playwright/test";
import type { AuthSession } from "../src/authSession";
import {
  terminalEndText,
  terminalErrorText,
  openTerminals,
  pastTerminals,
} from "../src/panels/remote/terminal/sessionModel";
import {
  clampTerminalSize,
  DEFAULT_TERMINAL_OPTIONS,
  openTerminalOperation,
  openTimeoutSecs,
  optionsSummary,
  sanitizeTerminalOptions,
  terminalOptionProblems,
} from "../src/panels/remote/terminal/launchOptions";
import {
  TerminalStream,
  type TerminalOutput,
  type TerminalSource,
} from "../src/panels/remote/terminal/terminalStream";
import type { TerminalStreamEnvironment } from "../src/panels/remote/terminal/terminalEnvironment";
import { ShellHost, type Shell } from "../src/panels/remote/terminal/shellHost";
import { TerminalRecording } from "../src/panels/remote/terminal/terminalRecording";
import { terminalTabs } from "../src/panels/remote/terminal/terminalTabs";
import type {
  TerminalReplayRecord,
  TerminalSessionRecord,
} from "../src/typesTerminal";

const session = { epoch: "test" } as AuthSession;

test("closing a tab while its opening read is in flight cancels the job", async () => {
  const host = new ShellHost();
  const reading = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<TerminalSessionRecord>();
  const canceled: string[] = [];
  host.connect(session, {
    createJob: async (body) => ({job_id:body.job_id} as import("../src/types").CreateJobResponse),
    cancelJob: async (_id, reason) => { canceled.push(reason); },
    loadJobTargets: async () => [],
    loadOutput: async () => { throw new Error("unexpected replay"); },
    loadTerminal: async () => { reading.resolve(); return ready.promise; },
  });
  try {
    const key = host.open("agent", DEFAULT_TERMINAL_OPTIONS, { rows: 22, cols: 100 }, {superKeyHex: "0".repeat(64)});
    await reading.promise;
    host.forget(key);
    ready.resolve(record({state: "open"}));
    await expect.poll(() => canceled).toEqual(["terminal_tab_closed"]);
    expect(host.getSnapshot()).toHaveLength(0);
  } finally {
    host.dispose();
  }
});

function record(
  overrides: Partial<TerminalSessionRecord> = {},
): TerminalSessionRecord {
  return {
    argv: ["/bin/bash", "-l"],
    client_id: "edge-1",
    close_reason: null,
    cols: 120,
    cwd: null,
    flow_window_bytes: 65_536,
    idle_timeout_secs: 3_600,
    job_id: "job-1",
    last_event: "terminal_open",
    last_input_seq: 0,
    last_status: "opened",
    observed_at: "2026-12-29T01:00:00Z",
    opened_at: "2026-12-29T01:00:00Z",
    output_dropped_bytes: 0,
    output_dropped_chunks: 0,
    output_first_seq: 1,
    output_next_seq: 1,
    output_replay_truncated: false,
    output_retained_bytes: 0,
    output_retained_first_seq: 1,
    rows: 40,
    session_id: "5f0c2a4e-0000-4000-8000-000000000001",
    state: "open",
    ...overrides,
  };
}

class FakeSocket {
  readyState = 0;
  readonly sent: Array<Record<string, unknown>> = [];
  private readonly listeners: Record<string, Array<(event: unknown) => void>> = {};

  constructor(readonly path: string) {}

  addEventListener(type: string, listener: unknown) {
    (this.listeners[type] ??= []).push(listener as (event: unknown) => void);
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", {});
  }

  async open() {
    this.readyState = 1;
    this.emit("open", {});
    await settled();
  }

  receive(frame: unknown) {
    this.emit("message", {
      data: typeof frame === "string" ? frame : JSON.stringify(frame),
    });
  }

  controls(type?: string) {
    return this.sent.filter(
      (frame) => frame.type !== "auth" && (!type || frame.type === type),
    );
  }

  private emit(type: string, event: unknown) {
    this.listeners[type]?.forEach((listener) => listener(event));
  }
}

function harness() {
  const sockets: FakeSocket[] = [];
  const frames: Array<() => void> = [];
  const timers: Array<{ callback: () => void; delay: number; done: boolean }> = [];
  let accessToken: string | null = "token-1";
  const credentialListeners = new Set<() => void>();
  const environment: TerminalStreamEnvironment = {
    cancelFrame: (handle) => {
      frames[handle - 1] = () => undefined;
    },
    clearTimer: (handle) => {
      timers[handle - 1].done = true;
    },
    credentials: {
      current: async () => (accessToken ? { accessToken } : null),
      known: () => accessToken !== null,
      subscribe: (_session, listener) => {
        credentialListeners.add(listener);
        return () => credentialListeners.delete(listener);
      },
    },
    openSocket: (path) => {
      const socket = new FakeSocket(path);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    requestFrame: (callback) => frames.push(callback),
    setTimer: (callback, delay) => timers.push({ callback, delay, done: false }),
  };
  return {
    environment,
    frames: () => {
      const waiting = frames.splice(0, frames.length, ...frames.map(() => () => undefined));
      waiting.forEach((callback) => callback());
    },
    renewCredentials: (next: string | null) => {
      accessToken = next;
      credentialListeners.forEach((listener) => listener());
    },
    runTimer: () => {
      const timer = timers.find((item) => !item.done);
      if (!timer) throw new Error("no timer is waiting");
      timer.done = true;
      timer.callback();
      return timer.delay;
    },
    sockets,
    timersWaiting: () => timers.filter((timer) => !timer.done).length,
  };
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
const base64 = (text: string | Uint8Array) =>
  Buffer.from(text as string).toString("base64");
const output = (terminal_seq: number, text: string | Uint8Array) => ({
  data_base64: base64(text),
  terminal_seq,
  type: "output",
});
const ready = (next_seq: number, extra: Record<string, unknown> = {}) => ({
  next_seq,
  session: record(),
  type: "ready",
  ...extra,
});

/** Collects what a screen would show. */
function screen(source: TerminalSource) {
  const parts: TerminalOutput[] = [];
  source.follow((part) => parts.push(part));
  return { parts, text: () => parts.map((part) => part.text).join("") };
}

async function connected(fromSeq = 1, nextSeq = fromSeq) {
  const world = harness();
  const stream = new TerminalStream(session, record(), fromSeq, world.environment);
  const shown = screen(stream);
  stream.attach();
  await world.sockets[0].open();
  world.sockets[0].receive(ready(nextSeq));
  return { ...world, ...shown, stream };
}

test("signs in first, sends nothing else before the server is ready", async () => {
  const world = harness();
  const stream = new TerminalStream(session, record(), 5, world.environment);
  stream.attach();
  expect(stream.getSnapshot().connection).toBe("connecting");
  expect(world.sockets[0].path).toBe(
    "/ws/terminal/edge-1/5f0c2a4e-0000-4000-8000-000000000001",
  );
  await world.sockets[0].open();
  expect(world.sockets[0].sent).toEqual([
    { access_token: "token-1", from_seq: 5, type: "auth" },
  ]);
  stream.sendInput("ls\r");
  stream.resize(100, 30);
  world.frames();
  expect(world.sockets[0].controls()).toEqual([]);
  expect(stream.getSnapshot().feedback).toContain("Nothing was sent");

  world.sockets[0].receive(ready(5));
  expect(stream.getSnapshot()).toMatchObject({ connection: "ready", feedback: null });
  stream.sendInput("ls\r");
  world.frames();
  // What was typed before is given up, not sent late.
  expect(world.sockets[0].controls("input")).toHaveLength(1);
});

test("shows output complete and in order, and splits old from new", async () => {
  const { parts, sockets, text } = await connected(1, 3);
  const euro = new TextEncoder().encode("€");
  sockets[0].receive(output(1, "old "));
  sockets[0].receive(output(2, euro.slice(0, 1)));
  sockets[0].receive(output(2, "again")); // a repeated part is dropped
  sockets[0].receive(output(3, euro.slice(1)));
  sockets[0].receive(output(4, " new"));
  expect(text()).toBe("old € new");
  expect(parts).toEqual([
    { historical: true, text: "old " },
    { historical: false, text: "€" },
    { historical: false, text: " new" },
  ]);
});

test("keeps output for the screen only until there is one", async () => {
  const world = harness();
  const stream = new TerminalStream(session, record(), 1, world.environment);
  stream.attach();
  await world.sockets[0].open();
  world.sockets[0].receive(ready(2));
  world.sockets[0].receive(output(1, "old "));
  world.sockets[0].receive(output(2, "new"));
  const first = screen(stream);
  world.sockets[0].receive(output(3, " newer"));
  expect(first.parts).toEqual([
    { historical: true, text: "old " },
    { historical: false, text: "new" },
    { historical: false, text: " newer" },
  ]);
  // The screen has it now; a shell that prints for hours must not be kept twice.
  expect(screen(stream).parts).toEqual([]);
});

test("reconnects from the last complete part instead of showing a gap", async () => {
  const { runTimer, sockets, stream, text } = await connected();
  sockets[0].receive(output(1, "one"));
  sockets[0].receive(output(3, "three"));
  expect(text()).toBe("one");
  expect(stream.getSnapshot().connection).toBe("reconnecting");
  expect(runTimer()).toBe(1_000);
  await sockets[1].open();
  expect(sockets[1].sent[0]).toMatchObject({ from_seq: 2 });
  sockets[1].receive(ready(4));
  sockets[1].receive(output(2, " two"));
  sockets[1].receive(output(3, " three"));
  expect(text()).toBe("one two three");

  // Unreadable answers end the same way.
  sockets[1].receive("{");
  expect(stream.getSnapshot().connection).toBe("reconnecting");
  expect(runTimer()).toBe(1_000);
});

test("keeps a character that was cut by a broken connection", async () => {
  const { runTimer, sockets, text } = await connected();
  const euro = new TextEncoder().encode("€");
  sockets[0].receive(output(1, euro.slice(0, 2)));
  sockets[0].close();
  runTimer();
  await sockets[1].open();
  sockets[1].receive(ready(2));
  sockets[1].receive(output(2, euro.slice(2)));
  expect(text()).toBe("€");
});

test("says so when older output is no longer kept", async () => {
  const world = harness();
  const stream = new TerminalStream(session, record(), 1, world.environment);
  stream.attach();
  await world.sockets[0].open();
  world.sockets[0].receive(ready(12, { available_first_seq: 9 }));
  world.sockets[0].receive(output(9, "nine"));
  expect(screen(stream).text()).toBe("nine");
  expect(stream.getSnapshot().olderOutputDropped).toBe(true);
});

test("waits longer after every failed attempt, at most 15 seconds", async () => {
  const world = harness();
  const stream = new TerminalStream(session, record(), 1, world.environment);
  stream.attach();
  const delays: number[] = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    world.sockets[attempt].close();
    delays.push(world.runTimer());
  }
  expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
  // One good connection starts the count again.
  await world.sockets[6].open();
  world.sockets[6].receive(ready(1));
  world.sockets[6].close();
  expect(world.runTimer()).toBe(1_000);
  expect(stream.getSnapshot().connection).toBe("reconnecting");
});

test("never repeats keys whose arrival is uncertain", async () => {
  const { frames, runTimer, sockets, stream } = await connected();
  stream.sendInput("rm -r build\r");
  frames();
  expect(sockets[0].controls("input")).toHaveLength(1);
  sockets[0].close();
  runTimer();
  await sockets[1].open();
  sockets[1].receive(ready(1));
  frames();
  expect(sockets[1].controls()).toEqual([]);
});

test("collects keys per frame and splits large pastes", async () => {
  const { frames, sockets, stream } = await connected();
  stream.sendInput("a");
  stream.sendInput("b");
  frames();
  expect(sockets[0].controls("input")).toHaveLength(1);
  expect(
    Buffer.from(sockets[0].controls("input")[0].data_base64 as string, "base64").toString(),
  ).toBe("ab");

  stream.sendInput("x".repeat(20_000));
  frames();
  const pieces = sockets[0].controls("input").slice(1);
  expect(pieces).toHaveLength(3);
  expect(
    pieces.map((frame) => Buffer.from(frame.data_base64 as string, "base64").length),
  ).toEqual([8_192, 8_192, 3_616]);
});

test("keeps the order and loses nothing while the server is slow", async () => {
  const { frames, sockets, stream } = await connected();
  const typed = () =>
    sockets[0]
      .controls("input")
      .map((frame) =>
        Buffer.from(frame.data_base64 as string, "base64").toString(),
      );
  const confirm = (index: number) => {
    const frame = sockets[0].controls("input")[index];
    sockets[0].receive({
      ack: {
        accepted: true,
        action: "input",
        input_seq: index + 1,
        message: "",
        request_id: frame.request_id,
        session_id: "x",
        status: "accepted",
      },
      type: "control_ack",
    });
  };
  for (const key of "systemctl status nginx\r") {
    stream.sendInput(key);
    frames();
  }
  // Four are on their way. The rest waits here, where it can be put together.
  expect(typed()).toEqual(["s", "y", "s", "t"]);
  expect(stream.getSnapshot().feedback).toBeNull();
  confirm(0);
  expect(stream.getSnapshot().record.last_input_seq).toBe(1);
  expect(typed().slice(4)).toEqual(["emctl status nginx\r"]);
  confirm(1);
  expect(typed().join("")).toBe("systemctl status nginx\r");
  stream.sendInput("q");
  frames();
  expect(typed().at(-1)).toBe("q");
});

test("sends every key once, however fast it is confirmed", async () => {
  const { frames, sockets, stream } = await connected();
  const [socket] = sockets;
  const send = socket.send.bind(socket);
  let seq = 0;
  socket.send = (data: string) => {
    send(data);
    const control = JSON.parse(data) as { request_id: string };
    socket.receive({
      ack: {
        accepted: true,
        action: "input",
        input_seq: (seq += 1),
        message: "terminal_input_accepted",
        request_id: control.request_id,
        session_id: record().session_id,
        status: "accepted",
      },
      type: "control_ack",
    });
  };
  const typed = `${"a".repeat(100)}${"b".repeat(9_000)}`;
  stream.sendInput(typed);
  frames();
  expect(
    socket
      .controls("input")
      .map((control) => Buffer.from(String(control.data_base64), "base64").toString())
      .join(""),
  ).toBe(typed);
});

test("refuses text as a whole when it is more than the API takes", async () => {
  const { frames, sockets, stream } = await connected();
  stream.sendInput("x".repeat(70_000));
  expect(stream.getSnapshot().feedback).toContain("Upload it as a file");
  frames();
  expect(sockets[0].controls("input")).toEqual([]);

  stream.sendInput("x".repeat(60_000));
  frames();
  stream.sendInput("y".repeat(6_000));
  expect(stream.getSnapshot().feedback).toContain("The last part was not sent");
  frames();
  expect(sockets[0].controls("input")).toHaveLength(4);
});

test("sends a size once, and again after reconnecting", async () => {
  const { runTimer, sockets, stream } = await connected();
  stream.resize(100, 30);
  stream.resize(100, 30);
  stream.resize(101, 30);
  expect(sockets[0].controls("resize")).toHaveLength(2);
  stream.detach();
  stream.attach();
  await sockets[1].open();
  sockets[1].receive(ready(1));
  stream.resize(101, 30);
  expect(sockets[1].controls("resize")).toHaveLength(1);
  expect(() => runTimer()).toThrow("no timer");
});

test("closes after the last keys, once, and stays closed", async () => {
  const { sockets, stream, timersWaiting } = await connected();
  stream.sendInput("exit\r");
  const closing = stream.close();
  await expect(stream.close()).rejects.toThrow("already closing");
  expect(sockets[0].controls().map((frame) => frame.type)).toEqual(["input", "close"]);
  expect(sockets[0].controls("close")[0]).toMatchObject({ reason: "operator_closed" });
  stream.sendInput("late");
  expect(stream.getSnapshot().feedback).toContain("closing");
  sockets[0].receive({
    ack: {
      accepted: true,
      action: "close",
      message: "",
      request_id: sockets[0].controls("close")[0].request_id,
      session_id: "x",
      status: "closed",
    },
    type: "control_ack",
  });
  await expect(closing).resolves.toMatchObject({ accepted: true });
  expect(stream.getSnapshot()).toMatchObject({
    connection: "closed",
    record: { close_reason: "operator_closed", state: "closed" },
  });
  sockets[0].close();
  expect(timersWaiting()).toBe(0);
});

test("a refused close leaves the terminal usable", async () => {
  const { frames, sockets, stream } = await connected();
  const closing = stream.close();
  sockets[0].receive({
    ack: {
      accepted: false,
      action: "close",
      message: "agent refused to close",
      request_id: sockets[0].controls("close")[0].request_id,
      session_id: "x",
      status: "rejected",
    },
    type: "control_ack",
  });
  await expect(closing).rejects.toThrow("agent refused to close");
  stream.sendInput("ls\r");
  frames();
  expect(sockets[0].controls("input")).toHaveLength(1);
});

test("a renewed sign-in continues the same output on a new connection", async () => {
  const { frames, renewCredentials, sockets, stream, text } = await connected();
  sockets[0].receive(output(1, "one"));
  const closing = stream.close();
  renewCredentials("token-2");
  await expect(closing).rejects.toThrow("not sent again");
  await sockets[1].open();
  expect(sockets[1].sent).toEqual([
    { access_token: "token-2", from_seq: 2, type: "auth" },
  ]);
  sockets[1].receive(ready(2));
  sockets[1].receive(output(2, " two"));
  expect(text()).toBe("one two");
  stream.sendInput("x");
  frames();
  expect(sockets[1].controls("input")).toHaveLength(1);

  // Signed out: nothing reconnects without credentials.
  renewCredentials(null);
  expect(stream.getSnapshot().connection).toBe("closed");
  expect(sockets).toHaveLength(2);
});

test("ends for good when the shell has ended, but not when its server is offline", async () => {
  const ended = await connected();
  ended.sockets[0].receive({
    session: record({ last_status: "exited", state: "exited" }),
    type: "session_state",
  });
  expect(ended.stream.getSnapshot()).toMatchObject({
    connection: "closed",
    record: { state: "exited" },
  });
  expect(ended.timersWaiting()).toBe(0);

  const offline = await connected();
  offline.sockets[0].receive({
    code: "terminal_agent_not_online",
    message: "terminal agent not online",
    recoverable: false,
    type: "error",
  });
  offline.sockets[0].close();
  expect(offline.stream.getSnapshot().feedback).toContain("offline");
  expect(offline.runTimer()).toBe(1_000);

  const foreign = await connected();
  foreign.sockets[0].receive({
    code: "terminal_session_not_owned",
    message: "terminal session not owned",
    recoverable: false,
    type: "error",
  });
  expect(foreign.stream.getSnapshot()).toMatchObject({
    connection: "closed",
    errorCode: "terminal_session_not_owned",
    feedback: "Another operator opened this terminal. You can read it, but not type.",
  });
  expect(foreign.timersWaiting()).toBe(0);
});

test.describe("opening", () => {
  test("sends the same request as before for the default options", () => {
    expect(
      openTerminalOperation(DEFAULT_TERMINAL_OPTIONS, "id-1", { cols: 120, rows: 40 }),
    ).toEqual({
      argv: ["/bin/sh", "-l"],
      cols: 120,
      cwd: null,
      flow_window_bytes: 65_536,
      idle_timeout_secs: 3_600,
      rows: 40,
      session_id: "id-1",
      type: "terminal_open",
      user_policy: "fail",
    });
    expect(openTimeoutSecs(DEFAULT_TERMINAL_OPTIONS)).toBe(3_600);
  });

  test("an idle limit above one hour does not raise the limit for opening", () => {
    const options = { ...DEFAULT_TERMINAL_OPTIONS, idleSecs: 86_400 };
    expect(openTerminalOperation(options, "id-1", { cols: 80, rows: 24 })).toMatchObject({
      idle_timeout_secs: 86_400,
    });
    expect(openTimeoutSecs(options)).toBe(3_600);
    expect(openTimeoutSecs({ ...options, idleSecs: 900 })).toBe(900);
  });

  test("never asks for a window the control plane refuses", () => {
    expect(clampTerminalSize({ cols: 312, rows: 140 })).toEqual({ cols: 240, rows: 120 });
    expect(clampTerminalSize({ cols: 4, rows: 1 })).toEqual({ cols: 20, rows: 5 });
    expect(clampTerminalSize({ cols: Number.NaN, rows: 24.9 })).toEqual({ cols: 20, rows: 24 });
  });

  test("covers every user choice", () => {
    const operation = (options: Partial<typeof DEFAULT_TERMINAL_OPTIONS>) =>
      openTerminalOperation({ ...DEFAULT_TERMINAL_OPTIONS, ...options }, "id", {
        cols: 80,
        rows: 24,
      });
    expect(operation({ runAs: "root" })).toMatchObject({ user: "root", user_policy: "fail" });
    expect(operation({ runAs: "root-if-possible" })).toMatchObject({
      user: "root",
      user_policy: "fallback",
    });
    expect(operation({ runAs: "other", user: " deploy " })).toMatchObject({ user: "deploy" });
    expect(operation({ directory: " /srv ", shell: "bash" })).toMatchObject({
      argv: ["/bin/bash", "-l"],
      cwd: "/srv",
    });
    expect(operation({ command: "/usr/bin/tmux new -A -s main", shell: "custom" }).argv).toEqual([
      "/usr/bin/tmux", "new", "-A", "-s", "main",
    ]);
  });

  test("checks options while typing and repairs stored ones", () => {
    expect(
      terminalOptionProblems({
        ...DEFAULT_TERMINAL_OPTIONS,
        command: "tmux",
        directory: "srv",
        runAs: "other",
        shell: "custom",
        user: "a b",
      }),
    ).toEqual({
      command: "Start with the full path, for example /usr/bin/zsh.",
      directory: "Start the path with a slash, for example /etc.",
      user: "This is not a valid user name.",
    });
    const stored = sanitizeTerminalOptions({
      command: "",
      directory: "broken",
      fontSize: 99,
      idleSecs: "3600",
      runAs: "somebody",
      shell: "custom",
    });
    expect(stored).toEqual({ ...DEFAULT_TERMINAL_OPTIONS, fontSize: 20 });
    expect(optionsSummary({ ...DEFAULT_TERMINAL_OPTIONS, directory: "/srv", runAs: "root" })).toBe(
      "Starts sh as root in /srv. Closes after 1 h without typing.",
    );
  });
});

test.describe("words", () => {
  test("say why a terminal is gone", () => {
    const text = (overrides: Partial<TerminalSessionRecord>) =>
      terminalEndText(record({ state: "closed", ...overrides }));
    expect(text({ last_status: "idle_timeout" })).toBe("Closed after 1 h without typing.");
    expect(text({ close_reason: "gateway_disconnected_timeout" })).toContain("offline");
    expect(text({ close_reason: "operator_closed", last_status: "closed" })).toBe(
      "Closed by an operator.",
    );
    expect(text({ close_reason: "job_target_agent_lost", state: "failed" })).toContain(
      "stopped answering",
    );
    expect(text({ close_reason: "terminal_session_limit_reached", state: "rejected" })).toContain(
      "8 open terminals",
    );
    expect(terminalEndText(record())).toBeNull();
    expect(terminalErrorText("rejected: execution_pty_policy_disabled")).toContain("switched off");
  });

  test("keep tabs apart and in place", () => {
    const first = record({ opened_at: "2026-12-29T01:00:00Z", session_id: "a" });
    const second = record({ opened_at: "2026-12-29T02:00:00Z", session_id: "b" });
    const ended = record({ session_id: "c", state: "exited" });
    expect(openTerminals([second, ended, first]).map((item) => item.session_id)).toEqual(["a", "b"]);
    expect(pastTerminals([second, ended, first])).toEqual([ended]);
  });

  test("tabs stand by age, keep their place, and leave out other people's", () => {
    const shell = (over: Partial<Shell>): Shell => ({
      clientId: "edge-1",
      failure: null,
      jobId: null,
      key: "edge-1:x",
      options: null,
      record: null,
      recording: null,
      sessionId: "x",
      stream: null,
      title: null,
      ...over,
    });
    const at = (hour: number, session_id: string, over = {}) =>
      record({ opened_at: `2026-12-29T0${hour}:00:00Z`, session_id, ...over });
    const opening = shell({
      key: "edge-1:new",
      options: { ...DEFAULT_TERMINAL_OPTIONS, shell: "bash" },
    });
    const second = shell({ key: "edge-1:b", record: at(2, "b"), title: "root@edge: /srv" });
    const past = shell({
      key: "edge-1:past",
      record: at(1, "past", { state: "exited" }),
      recording: {} as Shell["recording"],
    });
    const elsewhere = shell({ clientId: "edge-2", key: "edge-2:b" });
    const sessions = [at(3, "c"), at(1, "a"), at(2, "b"), at(4, "theirs"), at(1, "old", { state: "closed" })];
    const tabs = terminalTabs(
      "edge-1",
      [past, opening, second, elsewhere],
      sessions,
      (session) => session.session_id !== "theirs",
    );
    expect(tabs.map(({ key, title }) => [key, title])).toEqual([
      ["edge-1:a", "bash -l"],
      ["edge-1:b", "root@edge: /srv"],
      ["edge-1:c", "bash -l (2)"],
      ["edge-1:new", "bash"],
      ["edge-1:past", "bash -l (3)"],
    ]);
    // Connecting one does not move it.
    const connected = shell({ key: "edge-1:a", record: at(1, "a") });
    expect(
      terminalTabs("edge-1", [past, opening, second, connected], sessions, () => true).map((tab) => tab.key),
    ).toEqual(["edge-1:a", "edge-1:b", "edge-1:c", "edge-1:theirs", "edge-1:new", "edge-1:past"]);
  });
});

test.describe("recordings", () => {
  const chunk = (terminal_seq: number, text: string | Uint8Array) => ({
    created_at: "",
    data_base64: base64(text),
    job_id: "job-1",
    sha256_hex: "",
    size_bytes: text.length,
    terminal_seq,
  });
  const page = (
    chunks: ReturnType<typeof chunk>[],
    truncated: boolean,
  ): TerminalReplayRecord => ({
    available_first_seq: chunks[0]?.terminal_seq ?? null,
    byte_count: 0,
    chunk_count: chunks.length,
    chunks,
    client_id: "edge-1",
    from_seq: 1,
    next_seq: 99,
    session_id: "a",
    source: "terminal_output_chunks",
    truncated,
  });

  test("read every page, across a character that was cut", async () => {
    const euro = new TextEncoder().encode("€");
    const asked: number[] = [];
    const pages = [
      page([chunk(4, "one "), chunk(5, euro.slice(0, 1))], true),
      page([chunk(6, euro.slice(1)), chunk(7, " two")], false),
    ];
    const recording = new TerminalRecording(
      record({ output_retained_first_seq: 4, state: "closed" }),
      async (fromSeq) => {
        asked.push(fromSeq);
        return pages[asked.length - 1] ?? page([], false);
      },
    );
    await recording.read();
    const shown = screen(recording);
    expect(asked).toEqual([4, 6]);
    expect(shown.text()).toBe("one € two");
    expect(shown.parts.every((part) => part.historical)).toBe(true);
    expect(recording.getSnapshot()).toMatchObject({
      connection: "closed",
      feedback: null,
      olderOutputDropped: false,
    });
    // Reading again asks only for what came later.
    await recording.read();
    expect(asked).toEqual([4, 6, 8]);
  });

  test("say what is missing and what went wrong, and can be read again", async () => {
    let fail = true;
    const recording = new TerminalRecording(record(), async () => {
      if (fail) throw new Error("the control plane is not reachable");
      return page([chunk(3, "late")], false);
    });
    await recording.read();
    expect(recording.getSnapshot()).toMatchObject({
      connection: "closed",
      errorCode: "output_not_loaded",
    });
    expect(recording.getSnapshot().feedback).toContain("Could not read the output");
    fail = false;
    const shown = screen(recording);
    await recording.read();
    expect(shown.text()).toBe("late");
    expect(recording.getSnapshot()).toMatchObject({
      errorCode: null,
      feedback: null,
      olderOutputDropped: true,
    });
  });
});
