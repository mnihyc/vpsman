import { expect, test, type Page } from "@playwright/test";
import { readCanonicalAuthSession } from "./support/authSessionStorage";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  lockPrivilegeFromVault,
  openConsoleSubpage,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { terminalSessions } from "./support/jobSessionFixtures";
import { pageProblems } from "./support/pageChecks";
import { installRemoteServers } from "./support/remoteServerMock";

const SERVER = "#/remote/terminal/agent-sfo-01";
const [OPEN_SESSION, CLOSED_SESSION] = terminalSessions;
const OUTPUT = "durable replay line 1\nprompt$ € ready\n";

type TerminalControl = {
  cols?: number;
  data_base64?: string;
  reason?: string;
  request_id: string;
  rows?: number;
  type: string;
};

type MockWindow = typeof window & {
  __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
  __vpsmanGateTerminalInputAcks: () => void;
  __vpsmanLoseNextTerminalAnswer?: string;
  __vpsmanRejectNextTerminalControl?: string;
  __vpsmanReleaseTerminalInputAcks: () => void;
  __vpsmanTestRequests: {
    jobs: Array<Record<string, unknown>>;
    terminalControlAcks: Array<{ action: string }>;
    terminalControls: TerminalControl[];
  };
  __vpsmanTestWebSockets: Array<EventTarget & { readyState: number; url: string }>;
};

async function openServer(page: Page, address = SERVER) {
  await page.goto(`/${address}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

const keyboard = (page: Page) =>
  page.getByRole("tabpanel").locator(".xterm-helper-textarea");
const tab = (page: Page, name: string | RegExp) =>
  page.getByRole("tab", { name });
const status = (page: Page, text: string | RegExp) =>
  page.locator(".remTerminalStatus").getByText(text);

/** Connected, drawn, and ready for keys. */
async function enterTerminal(page: Page) {
  await expect(status(page, "Live")).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("ready");
  await page.getByRole("tab", { selected: true }).click();
  await expect(keyboard(page)).toBeFocused();
}

function controls(page: Page, type?: string): Promise<TerminalControl[]> {
  return page.evaluate(
    (wanted) =>
      (window as unknown as MockWindow).__vpsmanTestRequests.terminalControls.filter(
        (control) => !wanted || control.type === wanted,
      ),
    type,
  );
}

const typed = async (page: Page) =>
  (await controls(page, "input"))
    .map(({ data_base64: data }) => Buffer.from(data ?? "", "base64").toString())
    .join("");

const jobs = (page: Page) =>
  page.evaluate(
    () => (window as unknown as MockWindow).__vpsmanTestRequests.jobs,
  );

const terminalSockets = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as MockWindow).__vpsmanTestWebSockets.filter(
        (socket) => socket.url.includes("/ws/terminal/") && socket.readyState === 1,
      ).length,
  );

/** What the control plane pushes when a terminal has printed something. */
function announceOutput(page: Page, terminalSeq: number | null) {
  return page.evaluate(
    ([jobId, sessionId, seq]) => {
      const socket = (
        window as unknown as MockWindow
      ).__vpsmanTestWebSockets.find(
        (candidate) =>
          new URL(candidate.url, window.location.href).pathname === "/ws",
      );
      socket?.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            client_id: "agent-sfo-01",
            done: false,
            job_id: jobId,
            session_id: sessionId,
            terminal_seq: seq,
            type: "terminal_output_recorded",
          }),
        }),
      );
    },
    [OPEN_SESSION.job_id, OPEN_SESSION.session_id, terminalSeq] as const,
  );
}

async function copiedOutput(page: Page) {
  await page
    .getByRole("button", { name: "Copy the selection, or everything" })
    .click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

test.describe("terminal", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "keyboards, sockets and sizes do not depend on width");
  });

  test("types exact keys into the operator's own terminal without creating jobs", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.evaluate(() => {
      (window as unknown as MockWindow).__vpsmanFetchRequests?.splice(0);
    });
    await page.keyboard.type("uptime");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+C");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect.poll(() => typed(page)).toContain("uptime\r\u0003\t\u001b");
    await expect(keyboard(page)).toBeFocused();

    // Numbered output and keys stay on the terminal's own connection.
    await announceOutput(page, 4);
    await page.waitForTimeout(250);
    const requested = () =>
      page.evaluate(() =>
        (
          (window as unknown as MockWindow).__vpsmanFetchRequests ?? []
        ).filter(({ url }) =>
          /^\/api\/v1\/(terminal-sessions|jobs|audit|agents|fleet)/.test(
            new URL(url, window.location.href).pathname,
          ),
        ),
      );
    expect(await requested()).toEqual([]);
    // Without a number the terminal has begun or ended: only it is read again.
    await announceOutput(page, null);
    await expect.poll(requested).toEqual([
      {
        method: "GET",
        url: `/api/v1/terminal-sessions?client_id=agent-sfo-01&session_id=${OPEN_SESSION.session_id}&limit=1`,
      },
    ]);

    const sent = await controls(page);
    expect(JSON.stringify(sent)).not.toMatch(
      /local-super-password|privilege_assertion|input_seq/,
    );
    expect(sent.every(({ request_id: id }) => /^[0-9a-f-]{36}$/.test(id))).toBe(
      true,
    );
    expect(await jobs(page)).toEqual([]);
  });

  test("renews the connection without replacing the screen or repeating keys", async ({
    page,
  }) => {
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);

    const session = (await readCanonicalAuthSession(page))!;
    await page.evaluate((accessToken) => {
      const state = window as unknown as MockWindow & {
        __frames: Array<Record<string, unknown>>;
        __screen: Element | null;
      };
      state.__screen = document.querySelector(".xterm");
      state.__frames = [];
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (this.url.includes("/ws/terminal/")) {
          state.__frames.push(JSON.parse(String(data)));
        }
        return send.call(this, data);
      };
      state.__vpsmanGateTerminalInputAcks();
      const request = window.fetch;
      window.fetch = async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          window.location.href,
        );
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        return url.pathname === "/api/v1/terminal-sessions" &&
          headers.get("Authorization") === `Bearer ${accessToken}`
          ? new Response(JSON.stringify({ error: "access_token_expired" }), {
              headers: { "Content-Type": "application/json" },
              status: 401,
            })
          : request(input, init);
      };
    }, session.accessToken);
    await page.keyboard.type("abc");
    await expect.poll(() => typed(page)).toContain("abc");
    const before = await controls(page);

    const renewed = "c".repeat(64);
    await page.route("**/api/v1/auth/refresh", (route) =>
      route.fulfill({
        json: {
          access_token: renewed,
          expires_in_secs: 900,
          operator: session.operator,
          refresh_expires_in_secs: 1_209_600,
          refresh_token: "d".repeat(64),
          token_type: "Bearer",
        },
      }),
    );
    // Any request that finds the token expired renews it.
    await announceOutput(page, null);
    const signedIn = () =>
      page.evaluate(() =>
        (
          window as unknown as {
            __frames: Array<Record<string, unknown>>;
          }
        ).__frames.filter((frame) => frame.type === "auth"),
      );
    await expect
      .poll(signedIn)
      .toEqual([{ access_token: renewed, from_seq: 4, type: "auth" }]);
    await expect(status(page, "Live")).toBeVisible();
    await expect(keyboard(page)).toBeFocused();
    expect(await controls(page)).toEqual(before);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __screen: Element }).__screen ===
          document.querySelector(".xterm"),
      ),
    ).toBe(true);
    expect(await copiedOutput(page)).toBe(OUTPUT);
  });

  test("disconnecting sticks until somebody connects again", async ({ page }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.getByRole("button", { name: "Disconnect" }).click();
    const notConnected = page.getByText("Not connected", { exact: true });
    await expect(notConnected).toBeVisible();
    await page.waitForTimeout(250);
    await expect(notConnected).toBeVisible();
    expect(await terminalSockets(page)).toBe(0);
    // Leaving the page and coming back does not connect it either.
    await openConsoleSubpage(page, "Remote Operations", "services");
    await openConsoleSubpage(page, "Remote Operations", "terminal");
    await expect(notConnected).toBeVisible();
    expect(await controls(page, "close")).toEqual([]);

    await page.getByRole("button", { name: "Connect" }).click();
    await expect(status(page, "Live")).toBeVisible();
    await expect(keyboard(page)).toBeFocused();
  });

  test("sends keys without waiting for the answer to earlier ones", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.evaluate(() =>
      (window as unknown as MockWindow).__vpsmanGateTerminalInputAcks(),
    );
    await page.keyboard.type("a");
    await page.waitForTimeout(40);
    await page.keyboard.type("b");
    await expect.poll(() => controls(page, "input")).toHaveLength(2);
    const answered = () =>
      page.evaluate(
        () =>
          (
            window as unknown as MockWindow
          ).__vpsmanTestRequests.terminalControlAcks.filter(
            (ack) => ack.action === "input",
          ).length,
      );
    expect(await answered()).toBe(0);
    await page.evaluate(() =>
      (window as unknown as MockWindow).__vpsmanReleaseTerminalInputAcks(),
    );
    await expect.poll(answered).toBe(2);
  });

  test("reads a past terminal completely, without connecting to it", async ({
    page,
  }) => {
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    const past = [
      {
        ...OPEN_SESSION,
        close_reason: "operator",
        last_status: "closed",
        state: "closed",
      },
    ];
    await installConsoleApiMock(page, {
      storedAuthSession: true,
      terminalSessionsOverride: past,
    });
    await openServer(page);
    await expect(
      page.getByText("No terminal is open on edge-sfo-01 (fo01)"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Past terminals" }).click();
    const row = page.getByRole("row", { name: /sh -l/ });
    await expect(row).toContainText("Closed by an operator");
    await row.click();
    await expect(tab(page, /sh -l.*read-only/)).toBeVisible();
    await expect(status(page, "Closed by an operator.")).toBeVisible();
    await expect(page.locator(".xterm-rows")).toContainText("ready");
    expect(await terminalSockets(page)).toBe(0);
    expect(await copiedOutput(page)).toBe(OUTPUT);
    const saving = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save the output" }).click();
    expect((await saving).suggestedFilename()).toBe(
      "terminal-61616161-replay.txt",
    );
    await page.getByRole("button", { name: "Close sh -l" }).click();
    await expect(tab(page, /sh -l/)).toHaveCount(0);
    expect(await controls(page)).toEqual([]);
  });

  test("needs the unlock only to open a terminal, and opens it in its real size", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await page
      .getByRole("button", { name: "New terminal with other options" })
      .click();
    const form = page.getByRole("dialog", { name: /New terminal on/ });
    await form.getByLabel("Shell").selectOption("bash");
    await form.getByLabel(/^Start in/).fill("srv");
    await form.getByLabel("Run as").selectOption("root");
    await form.getByLabel("Close when idle for", { exact: true }).fill("4");
    await form.getByLabel("Output to keep", { exact: true }).selectOption({ label: "256 KB" });
    await form.getByRole("button", { name: "Open terminal" }).click();
    await expect(form.getByText(/Start the path with a slash/)).toBeVisible();
    await form.getByLabel(/^Start in/).fill("/srv");
    await form.getByRole("button", { name: "Open terminal" }).click();
    await fillUnlockDialog(page);
    await expect(tab(page, /bash -l.*connected/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(keyboard(page)).toBeFocused();

    const [opened, ...others] = await jobs(page);
    expect(others).toEqual([]);
    expect(opened).toMatchObject({
      command: "terminal_open",
      confirmed: true,
      force_unprivileged: false,
      // The idle limit is not the time limit of the job that opens it.
      max_timeout_secs: 3_600,
      operation: {
        argv: ["/bin/bash", "-l"],
        cwd: "/srv",
        flow_window_bytes: 262_144,
        idle_timeout_secs: 14_400,
        type: "terminal_open",
        user: "root",
        user_policy: "fail",
      },
      privileged: true,
      target_client_ids: ["agent-sfo-01"],
    });
    expect(opened.privilege_assertion).toBeTruthy();
    const { cols, rows, session_id: sessionId } = opened.operation as Record<
      string,
      unknown
    >;
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    // It fits already, so the first screen of the shell is not drawn twice.
    await expect(status(page, `${cols} × ${rows}`)).toBeVisible();
    for (const resize of (await controls(page, "resize")).slice(-1)) {
      expect(resize).toMatchObject({ cols, rows });
    }

    await lockPrivilegeFromVault(page);
    await page.getByRole("tab", { selected: true }).click();
    await page.keyboard.press("Control+C");
    await expect.poll(() => typed(page)).toContain("\u0003");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The options are remembered: one click opens the next one the same way.
    await page.getByRole("button", { exact: true, name: "New terminal" }).click();
    await fillUnlockDialog(page);
    await expect(tab(page, /bash -l \(2\).*connected/)).toBeVisible();
    expect((await jobs(page))[1]).toMatchObject({
      operation: { argv: ["/bin/bash", "-l"], cwd: "/srv", user: "root" },
    });
  });

  test("says why a terminal did not open, and tries again", async ({ page }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await page.evaluate(() => {
      const request = window.fetch;
      let refused = false;
      window.fetch = async (input, init) => {
        if (
          !refused &&
          String(input).includes("/api/v1/jobs") &&
          init?.method === "POST"
        ) {
          refused = true;
          return new Response(
            JSON.stringify({ error: "terminal_session_limit_reached" }),
            { headers: { "Content-Type": "application/json" }, status: 409 },
          );
        }
        return request(input, init);
      };
    });
    await page.getByRole("button", { exact: true, name: "New terminal" }).click();
    await fillUnlockDialog(page);
    await expect(page.getByText("The terminal did not open")).toBeVisible();
    await expect(
      page.getByText("This server already has 8 open terminals. Close one first."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(tab(page, /sh -l \(2\).*connected/)).toBeVisible();
    expect(await jobs(page)).toHaveLength(1);
  });

  test("one that waits for a busy server says so, and is taken back with its tab", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    const servers = await installRemoteServers(page);
    servers.block();
    await openServer(page);
    await page.getByRole("button", { exact: true, name: "New terminal" }).click();
    await fillUnlockDialog(page);
    await expect(
      page.getByText(/edge-sfo-01 \(fo01\) is busy: Apply settings/),
    ).toBeVisible({ timeout: 10_000 });
    await expect(status(page, "Opening")).toBeVisible();
    // It is still opening, so there is nothing to open again.
    await expect(page.getByRole("button", { name: "Open again" })).toHaveCount(0);
    expect(await pageProblems(page)).toEqual([]);
    await page.getByRole("button", { exact: true, name: "Close sh" }).click();
    await expect(tab(page, /opening/)).toHaveCount(0);
    await expect
      .poll(() => servers.canceled)
      .toEqual([{ command: "terminal_open", reason: "terminal_tab_closed" }]);
  });

  test("closing asks once, shows a refusal, and can be repeated", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.getByRole("button", { name: "Close sh -l" }).click();
    const question = page.getByRole("dialog", { name: "Close sh -l?" });
    await expect(question).toContainText("edge-sfo-01 (fo01)");
    await page.evaluate(() => {
      (
        window as unknown as MockWindow
      ).__vpsmanRejectNextTerminalControl = "close";
    });
    await question.getByRole("button", { name: "Close terminal" }).click();
    await expect(question).toContainText("terminal_close_rejected_for_test");
    await question.getByRole("button", { name: "Close terminal" }).click();
    await expect(question).toBeHidden();
    await expect(page.getByText("Terminal closed")).toBeVisible();
    await expect(tab(page, /sh -l/)).toHaveCount(0);
    expect(
      (await controls(page, "close")).map(({ reason }) => reason),
    ).toEqual(["operator_closed", "operator_closed"]);
    expect(await jobs(page)).toEqual([]);
  });

  test("an answer to closing that got lost is looked up, not asked for again", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.getByRole("button", { name: "Close sh -l" }).click();
    await page.evaluate(() => {
      (
        window as unknown as MockWindow
      ).__vpsmanLoseNextTerminalAnswer = "close";
    });
    const question = page.getByRole("dialog", { name: "Close sh -l?" });
    await question.getByRole("button", { name: "Close terminal" }).click();
    await expect(page.getByText("Terminal closed")).toBeVisible();
    await expect(question).toBeHidden();
    await expect(tab(page, /sh -l/)).toHaveCount(0);
    expect(await controls(page, "close")).toHaveLength(1);
  });

  test("another operator's terminal is only read, and only when asked for", async ({
    page,
  }) => {
    const theirs = [
      {
        ...OPEN_SESSION,
        opened_by: "99999999-aaaa-4bbb-8ccc-000000000002",
      },
      CLOSED_SESSION,
    ];
    await installConsoleApiMock(page, {
      storedAuthSession: true,
      terminalSessionsOverride: theirs,
    });
    await openServer(page);
    await expect(
      page.getByText("1 terminal is open on edge-sfo-01 (fo01)"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open and past terminals" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "View read-only" }).click();
    await expect(
      status(page, /Read-only view of an open terminal/),
    ).toBeVisible();
    await expect(page.locator(".xterm-rows")).toContainText("ready");
    await page.locator(".xterm-screen").click();
    await page.keyboard.type("whoami");
    await page.waitForTimeout(100);
    expect(await terminalSockets(page)).toBe(0);
    expect(await controls(page)).toEqual([]);
  });

  test("terminals keep their screens, and only a visible one is resized", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.getByRole("button", { exact: true, name: "New terminal" }).click();
    await fillUnlockDialog(page);
    await expect(tab(page, /sh -l \(2\).*connected/)).toBeVisible();
    await expect(page.locator(".xterm-rows")).toContainText("ready");
    expect(await terminalSockets(page)).toBe(2);
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      document.querySelector(".xterm")!.setAttribute("data-second", "");
    });

    // Another page, a smaller window: nobody looks, so nothing is resized.
    await openConsoleSubpage(page, "Remote Operations", "services");
    const before = (await controls(page, "resize")).length;
    await page.setViewportSize({ height: 700, width: 1_100 });
    await page.waitForTimeout(300);
    expect(await controls(page, "resize")).toHaveLength(before);
    expect(await terminalSockets(page)).toBe(2);

    await openConsoleSubpage(page, "Remote Operations", "terminal");
    await expect(page.locator(".xterm[data-second]")).toBeVisible();
    await expect.poll(() => controls(page, "resize")).toHaveLength(before + 1);
    const inside = await page.evaluate(() => {
      const place = document.querySelector("[role=tabpanel]")!.getBoundingClientRect();
      const screen = document.querySelector(".xterm-screen")!.getBoundingClientRect();
      return screen.bottom <= place.bottom && screen.right <= place.right;
    });
    expect(inside).toBe(true);
    await page.getByRole("tab").first().click();
    await expect(page.locator(".xterm[data-second]")).toHaveCount(0);
    await expect(page.locator(".xterm-rows")).toContainText("ready");
  });

  test("the full window keeps keys in the terminal and gives the focus back", async ({
    page,
  }) => {
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    const toggle = page.getByRole("button", { name: /full window/i });
    await toggle.click();
    await expect(keyboard(page)).toBeFocused();
    await page.keyboard.type("hostname");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect.poll(() => typed(page)).toContain("hostname\r\t\u001b");
    // Everything behind it is out of reach.
    const behind = page.locator(".app > .sidebar");
    await expect(behind).toHaveJSProperty("inert", true);
    const box = await page.locator(".remTerminal").boundingBox();
    expect(box).toMatchObject({ x: 0, y: 0 });

    // A click beside the terminal takes the keyboard away from the shell.
    const before = await typed(page);
    await page.locator(".remTerminalStatus").click({ position: { x: 4, y: 4 } });
    await expect(keyboard(page)).not.toBeFocused();
    await page.keyboard.type("ignored");
    expect(await typed(page)).toBe(before);
    await page.locator(".xterm-screen").click();
    await page.keyboard.type("accepted");
    await expect.poll(() => typed(page)).toBe(`${before}accepted`);

    // Ctrl+Shift+Up leaves the terminal, Esc then leaves the full window.
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect(page.getByRole("tab", { selected: true })).toBeFocused();
    await toggle.click();
    await expect(behind).toHaveJSProperty("inert", false);
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(behind).toHaveJSProperty("inert", true);
    await page.keyboard.press("Control+Shift+ArrowUp");
    await page.keyboard.press("Escape");
    await expect(behind).toHaveJSProperty("inert", false);
  });

  test("copies the right text after repeated, split and missing parts", async ({
    page,
  }) => {
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await enterTerminal(page);
    await page.evaluate((session) => {
      const socket = (
        window as unknown as MockWindow
      ).__vpsmanTestWebSockets.find((candidate) =>
        candidate.url.includes("/ws/terminal/"),
      );
      const receive = (frame: Record<string, unknown>) =>
        socket?.dispatchEvent(
          new MessageEvent("message", { data: JSON.stringify(frame) }),
        );
      const bytes = (...values: number[]) => btoa(String.fromCharCode(...values));
      receive({ data_base64: bytes(0xe2), terminal_seq: 4, type: "output" });
      receive({ data_base64: bytes(0x82, 0xac), terminal_seq: 5, type: "output" });
      receive({ data_base64: bytes(0x82, 0xac), terminal_seq: 5, type: "output" });
      receive({ data_base64: bytes(0xe2), terminal_seq: 6, type: "output" });
      receive({
        available_first_seq: 8,
        from_seq: 7,
        next_seq: 9,
        replay_truncated: true,
        session,
        type: "ready",
      });
      receive({ data_base64: bytes(0x82, 0xac), terminal_seq: 8, type: "output" });
    }, OPEN_SESSION);
    await expect(status(page, "older output is gone")).toBeVisible();
    expect(await copiedOutput(page)).toBe(`${OUTPUT}€��\n`);
  });
});

test("every state of the terminal is readable, fits and is named", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openServer(page);
  await expect(status(page, "Live")).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("ready");
  expect(await pageProblems(page)).toEqual([]);
  await page.getByRole("button", { name: "Find in the output" }).click();
  const find = page.getByRole("searchbox", { name: "Find in the output" });
  await find.fill("prompt");
  await expect(page.getByText("Not found")).toHaveCount(0);
  await find.fill("nothing like this");
  await expect(page.getByText("Not found")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  await find.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(keyboard(page)).toBeFocused();
  await page.getByRole("button", { name: "Past terminals" }).click();
  await expect(page.getByText("No past terminals on this server")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
  await page
    .getByRole("button", { name: "New terminal with other options" })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await pageProblems(page)).toEqual([]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("the keys that a phone does not have are at hand", async ({
    isMobile,
    page,
  }) => {
    test.skip(!isMobile, "a computer has these keys");
    await installConsoleApiMock(page, { storedAuthSession: true });
    await openServer(page);
    await expect(status(page, "Live")).toBeVisible();
    const keys = page.getByRole("toolbar", { name: "Terminal keys" });
    await keys.getByRole("button", { exact: true, name: "Ctrl" }).tap();
    await page.keyboard.type("c");
    await keys.getByRole("button", { name: "Up" }).tap();
    await keys.getByRole("button", { name: "Tab" }).tap();
    await expect.poll(() => typed(page)).toBe("\u0003\u001b[A\t");
    expect(await pageProblems(page)).toEqual([]);
  });
});

test("the page of all servers leads to one of their terminals, and Back to all of them", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openServer(page, "#/remote/terminal");
  await page.getByRole("button", { name: /^Past \d/ }).click();
  await expect(page.locator("[data-row-id]")).toContainText(
    "core-fra-02 (ra02)",
  );
  await page.getByRole("button", { name: /^Open \d/ }).click();
  await page.getByText("sh -l").first().click();
  await expect(page).toHaveURL(/#\/remote\/terminal\/agent-sfo-01$/);
  await expect(status(page, "Live")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/remote\/terminal$/);
  await expect(page.locator("[data-row-id]").first()).toContainText("sh -l");
  await page.goForward();
  await expect(status(page, "Live")).toBeVisible();
});

test("a server beside the list opens a terminal in the way that is set there", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "a phone has the same list of servers behind a button");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openServer(page, "#/remote/terminal");
  const pane = page.getByRole("region", { name: "New terminal" });
  await pane.getByLabel("Shell").selectOption("bash");
  await pane.getByLabel(/^Start in/).fill("srv");
  const server = pane.getByRole("option", { name: /edge-sfo-01/ }).last();
  await server.click();
  await expect(pane.getByText(/Start the path with a slash/)).toBeVisible();
  await expect(page).toHaveURL(/#\/remote\/terminal$/);
  await pane.getByLabel(/^Start in/).fill("/srv");
  await server.click();
  await fillUnlockDialog(page);
  await expect(tab(page, /bash -l.*connected/)).toBeVisible();
  expect((await jobs(page))[0]).toMatchObject({
    operation: { argv: ["/bin/bash", "-l"], cwd: "/srv" },
    target_client_ids: ["agent-sfo-01"],
  });
  // The next one starts the same way, and says so.
  await expect(
    page.getByRole("button", {
      name: "New terminal with other options: bash in /srv",
    }),
  ).toBeVisible();
});

test("without a terminal the page asks how to open one, and the next server shows the same view", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openServer(page, "#/remote/terminal/agent-fra-02");
  const form = page.getByRole("form", { name: "New terminal" });
  await form.getByLabel("Shell").selectOption("plain");
  await form.getByRole("button", { name: "Open terminal" }).click();
  await fillUnlockDialog(page);
  await expect.poll(() => jobs(page)).toHaveLength(1);
  expect((await jobs(page))[0]).toMatchObject({
    operation: { argv: ["/bin/sh"] },
    target_client_ids: ["agent-fra-02"],
  });

  await page.getByRole("button", { name: /^Past terminals 1/ }).click();
  await expect(page.locator("[data-row-id]")).toHaveCount(1);
  await page.locator(".remSwitcher").click();
  await page.getByRole("option", { name: /backup-nyc-03/ }).last().click();
  await expect(page).toHaveURL(/#\/remote\/terminal\/agent-nyc-03$/);
  await expect(
    page.getByRole("button", { name: /^Past terminals/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("a terminal can be closed from the list of all servers", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the requests do not depend on the width");
  await installConsoleApiMock(page, { storedAuthSession: true });
  await openServer(page, "#/remote/terminal");
  await page
    .getByRole("button", { name: /^Close terminal: / })
    .click();
  const question = page.getByRole("dialog", { name: "Close sh -l?" });
  await expect(question).toContainText("edge-sfo-01");
  await question.getByRole("button", { name: "Close terminal" }).click();
  await expect(question).toBeHidden();
  expect(await controls(page, "close")).toHaveLength(1);
  await expect(page).toHaveURL(/#\/remote\/terminal$/);
});

test("the list of all servers closes no shell of somebody else", async ({
  isMobile,
  page,
}) => {
  await installConsoleApiMock(page, {
    storedAuthSession: true,
    terminalSessionsOverride: [
      {
        ...OPEN_SESSION,
        opened_by: "99999999-aaaa-4bbb-8ccc-000000000002",
      },
      CLOSED_SESSION,
    ] as typeof terminalSessions,
  });
  await openServer(page, "#/remote/terminal");
  const close = page.getByRole("button", { name: /^Close terminal: / });
  await expect(close).toBeDisabled();
  if (isMobile) await close.tap({ force: true });
  else await close.hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Only whoever opened it can close it",
  );
});
