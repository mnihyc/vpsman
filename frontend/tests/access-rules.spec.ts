import { expect, test } from "@playwright/test";
import { ApiResponseError } from "../src/api";
import {
  accessChange,
  accessDraftOf,
  accessProblems,
  newAccessDraft,
  sameAccess,
  withRole,
} from "../src/panels/access/accessDraft";
import {
  connectionProblems,
  sameConnection,
} from "../src/panels/access/connection";
import {
  gatewayAddresses,
  gatewayAddressesProblem,
  gatewayAddressSummary,
  gatewayEntries,
} from "../src/panels/access/gatewayAddresses";
import { buildInstallCommand } from "../src/panels/access/installCommand";
import {
  createPassword,
  MIN_PASSWORD_LENGTH,
} from "../src/panels/access/passwords";
import {
  defaultPermissions,
  describePermissions,
  hasPermission,
  PERMISSION_AREAS,
  unnamedPermissions,
  withPermission,
} from "../src/panels/access/permissions";
import {
  accessRevoked,
  followUpProblems,
  hasConnected,
  rejectedServerField,
  retireReasonLabel,
  serverIdProblem,
  serverKeyErrorText,
} from "../src/panels/access/serverKeys";
import {
  accessByOperator,
  deviceLabel,
  groupSignIns,
  isSessionUsable,
  sessionState,
  signInOrigin,
  signInResult,
  signInsBySession,
} from "../src/panels/access/sessions";
import {
  accountExists,
  signInErrorText,
  signInProblems,
  signInRequest,
} from "../src/panels/access/signIn";
import {
  EMPTY_UNLOCK_DRAFT,
  readSalt,
  savedUnlockProblem,
  unlockProblems,
} from "../src/panels/access/unlockInput";
import type {
  AgentView,
  OperatorAuthEventRecord,
  OperatorSessionRecord,
  OperatorView,
} from "../src/types";

/* Sign-in ------------------------------------------------------------------- */

const signIn = { code: "", password: "a-long-password", username: "olga" };

test("sign-in finds what is missing before anything is sent", () => {
  expect(signInProblems(signIn, "sign-in")).toEqual({});
  expect(
    signInProblems({ code: "", password: "", username: "" }, "sign-in"),
  ).toEqual({
    password: "Enter your password.",
    username: "Enter your username.",
  });
  expect(signInProblems({ ...signIn, password: "short" }, "sign-in")).toEqual({
    password: "Passwords have at least 12 characters.",
  });
  expect(signInProblems({ ...signIn, password: "short" }, "first-run")).toEqual({
    password: "Use at least 12 characters.",
  });
  expect(signInProblems({ ...signIn, code: "12345" }, "sign-in")).toEqual({
    code: "The code has 6 digits.",
  });
});

test("the code is sent only when there is one, and never on first run", () => {
  expect(signInRequest(signIn, "sign-in")).toEqual({
    body: { password: "a-long-password", username: "olga" },
    path: "/api/v1/auth/login",
  });
  expect(signInRequest({ ...signIn, code: "123456" }, "sign-in").body).toEqual({
    password: "a-long-password",
    totp_code: "123456",
    username: "olga",
  });
  expect(signInRequest({ ...signIn, code: "123456" }, "first-run")).toEqual({
    body: { password: "a-long-password", username: "olga" },
    path: "/api/v1/auth/bootstrap",
  });
});

test("a refused sign-in never says which part was wrong", () => {
  const text = signInErrorText(new ApiResponseError(401, "invalid_credentials"));
  expect(text).toContain("Username, password or code is wrong.");
  expect(
    signInErrorText(new ApiResponseError(429, "operator_login_throttled")),
  ).toBe("Too many attempts. Wait a few minutes before you try again.");
  const taken = new ApiResponseError(409, "operator_already_exists");
  expect(accountExists(taken, "first-run")).toBe(true);
  expect(accountExists(taken, "sign-in")).toBe(false);
});

/* Unlock -------------------------------------------------------------------- */

test("the salt is accepted the way the control plane prints it", () => {
  const salt = "0a".repeat(32);
  for (const input of [
    salt,
    ` ${salt.toUpperCase()}\n`,
    `VPSMAN_SUPER_SALT_HEX=${salt}`,
    `export VPSMAN_SUPER_SALT_HEX="${salt}"`,
    `export VPSMAN_SUPER_SALT_HEX = '${salt}'`,
  ]) {
    expect(readSalt(input)?.toLowerCase(), input).toBe(salt);
  }
  expect(readSalt("not hex")).toBeNull();
  expect(readSalt("")).toBeNull();
});

test("unlocking names every missing field in the order they are shown", () => {
  expect(unlockProblems("passphrase", EMPTY_UNLOCK_DRAFT)).toEqual([
    ["passphrase", "Enter the passphrase."],
  ]);
  expect(
    unlockProblems("password", { ...EMPTY_UNLOCK_DRAFT, remember: true }).map(
      ([field]) => field,
    ),
  ).toEqual(["superPassword", "salt", "newPassphrase"]);
  expect(
    unlockProblems("password", {
      ...EMPTY_UNLOCK_DRAFT,
      salt: "0a".repeat(32),
      superPassword: "x",
    }),
  ).toEqual([]);
});

test("a wrong passphrase is not mistaken for a damaged saved unlock", () => {
  const wrong = new Error("");
  wrong.name = "OperationError";
  expect(savedUnlockProblem(wrong)).toBe(
    "That passphrase does not open the saved unlock.",
  );
  expect(savedUnlockProblem(new SyntaxError("Unexpected token"))).toContain(
    "damaged",
  );
});

/* Adding a server ----------------------------------------------------------- */

test("gateway addresses follow the rules of the installer", () => {
  for (const good of [
    "gw.example.com:9443",
    "[2001:db8::1]:9443",
    "[::ffff:192.0.2.1]:9443",
    "192.0.2.10:1",
    "gw.example.com:9443\ngw-backup.example.com:9443",
    " gw.example.com:9443 , gw2.example.com:9443 \n",
  ]) {
    expect(gatewayAddressesProblem(good), good).toBeNull();
  }
  for (const bad of [
    "",
    "gw.example.com",
    "gw.example.com:not-a-port",
    "gw.example.com:0",
    "gw.example.com:65536",
    "2001:db8::1:9443",
    "[fe80::1%eth0]:9443",
    "bad_host.example:9443",
    "999.0.0.1:9443",
    "001.2.3.4:9443",
    "[::ffff:001.2.3.4]:9443",
    "a b:9443",
    "main=gw.example.com:9443=10",
    Array.from({ length: 17 }, (_, index) => `gw${index}:9443`).join("\n"),
  ]) {
    expect(gatewayAddressesProblem(bad), bad).not.toBeNull();
  }
  // With several lines, the message says which one it is.
  expect(gatewayAddressesProblem("gw:9443\ngw:x")).toMatch(/^Line 2: /);
  expect(gatewayAddressSummary("gw.example.com:9443")).toBe(
    "gw.example.com:9443",
  );
  expect(gatewayAddressSummary("x:1\ny:2\nz:3")).toBe("x:1 and 2 more");
});

test("the order of the gateway addresses is their priority", () => {
  const stored =
    "backup=[2001:db8::5]:9443=20, primary=gw.example.com:9443=7\nafter=gw.example.com:443=7";
  // The way an agent sorts them: by priority, then by name.
  expect(gatewayAddresses(stored)).toBe(
    "gw.example.com:443\ngw.example.com:9443\n[2001:db8::5]:9443",
  );
  // Nothing is rewritten as long as the addresses are the same.
  expect(gatewayEntries(`${gatewayAddresses(stored)}\n`, stored)).toBe(
    "backup=[2001:db8::5]:9443=20\nprimary=gw.example.com:9443=7\nafter=gw.example.com:443=7",
  );
  // New ones are named after themselves, the others keep their name.
  expect(
    gatewayEntries("[2001:db8::7]:443, gw.example.com:9443", stored),
  ).toBe(
    "2001:db8::7:443=[2001:db8::7]:443=10\nprimary=gw.example.com:9443=20",
  );
  expect(gatewayEntries("gw.example.com:9443", "")).toBe(
    "gw.example.com:9443=gw.example.com:9443=10",
  );
  expect(gatewayEntries("", stored)).toBe("");
  // The installer refuses names of more than 64 characters.
  const long = `${"a".repeat(60)}.example.com:9443`;
  expect(gatewayEntries(long, "").split("=")[0]).toHaveLength(64);
});

test("a connection needs a real key and at least one address", () => {
  const connection = {
    addresses: "gw.example.com:9443",
    publicKeyHex: "1".repeat(64),
  };
  expect(connectionProblems(connection)).toEqual({});
  expect(
    Object.keys(connectionProblems({ addresses: "", publicKeyHex: "abc" })),
  ).toEqual(["publicKeyHex", "addresses"]);
  // Spaces and line breaks around the values are not a change.
  expect(
    sameConnection(connection, {
      addresses: ` ${connection.addresses}\n`,
      publicKeyHex: ` ${connection.publicKeyHex}`,
    }),
  ).toBe(true);
});

test("the install command is complete and quotes every value", () => {
  const command = (mode: "root" | "staged" | "user", clientId = "edge-04") =>
    buildInstallCommand({
      clientId,
      gatewayEntries: "main=gw.example.com:9443=10",
      gatewayPublicKeyHex: "1".repeat(64),
      mode,
      privateKeyHex: "2".repeat(64),
      release: "latest",
    });
  expect(command("root")).toBe(
    [
      'agent_install_tmp="$(mktemp -d)" &&',
      `(trap 'rm -rf -- "$agent_install_tmp"' EXIT;`,
      "curl -fL --retry 2 --connect-timeout 5 --max-time 30",
      "'https://raw.githubusercontent.com/mnihyc/vpsman/main/deploy/install-agent.sh'",
      '-o "$agent_install_tmp/install-agent.sh" &&',
      "env VPSMAN_AGENT_RELEASE='latest'",
      "VPSMAN_INSTALL_MODE='root'",
      "VPSMAN_AGENT_CLIENT_ID='edge-04'",
      `VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX='${"2".repeat(64)}'`,
      `VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX='${"1".repeat(64)}'`,
      "VPSMAN_GATEWAY_ENDPOINTS='main=gw.example.com:9443=10'",
      'bash "$agent_install_tmp/install-agent.sh")',
    ].join(" "),
  );
  expect(command("user")).toContain("VPSMAN_INSTALL_MODE='user'");
  expect(command("user")).not.toContain("VPSMAN_AGENT_ENABLE_SERVICE");
  expect(command("staged")).toContain("VPSMAN_INSTALL_MODE='unprivileged'");
  expect(command("staged")).toContain("VPSMAN_AGENT_ENABLE_SERVICE='0'");
  expect(command("root", "a'; rm -rf /; '")).toContain(
    "VPSMAN_AGENT_CLIENT_ID='a'\\''; rm -rf /; '\\'''",
  );
});

test("a refused server is explained at the field it is about", () => {
  expect(serverIdProblem("edge-04")).toBeNull();
  expect(serverIdProblem(" ")).toBe("Enter a server ID.");
  expect(serverIdProblem("edge 04")).toContain("letters, digits");
  expect(serverIdProblem("x".repeat(121))).toContain("120");
  const failure = (code: string) => new ApiResponseError(409, code);
  expect(rejectedServerField(failure("client_id_already_registered"))).toBe(
    "serverId",
  );
  expect(rejectedServerField(failure("display_name_already_exists"))).toBe(
    "displayName",
  );
  expect(
    rejectedServerField(failure("agent_identity_key_already_registered")),
  ).toBe("publicKeyHex");
  expect(rejectedServerField(failure("reserved_inner_tag_selector"))).toBe("tags");
  expect(rejectedServerField(failure("internal_error"))).toBeNull();
  expect(serverKeyErrorText(failure("client_id_already_registered"))).toBe(
    "Another server already has this ID.",
  );
});

test("a server counts as connected only with a new process", () => {
  const server = (change: Partial<AgentView>) =>
    ({
      last_seen_at: "2026-06-02T10:00:00Z",
      process_incarnation_id: "process-2",
      status: "online",
      ...change,
    }) as AgentView;
  expect(hasConnected(server({}), null)).toBe(true);
  // The last report of the old key does not count for the new one.
  expect(hasConnected(server({}), "process-2")).toBe(false);
  expect(hasConnected(server({}), "process-1")).toBe(true);
  expect(hasConnected(server({ status: "offline" }), null)).toBe(false);
  expect(hasConnected(server({ last_seen_at: null }), null)).toBe(false);
  expect(hasConnected(server({ process_incarnation_id: null }), null)).toBe(
    false,
  );
  expect(hasConnected(undefined, null)).toBe(false);
});

test("a server is locked out by its state or by its retired key", () => {
  expect(accessRevoked({ current_key_revoked: false, status: "online" })).toBe(
    false,
  );
  expect(accessRevoked({ current_key_revoked: true, status: "offline" })).toBe(
    true,
  );
  expect(accessRevoked({ current_key_revoked: false, status: "revoked" })).toBe(
    true,
  );
  expect(retireReasonLabel("client_key_replaced")).toBe("Replaced by a new key");
  expect(retireReasonLabel("lost host rebuild")).toBe("Lost host rebuild");
  expect(retireReasonLabel(null)).toBe("Revoked by an operator");
});

test("steps that failed after a change are told apart from the change", () => {
  expect(
    followUpProblems([
      { error: null, operation: "gateway_session_disconnect", status: "completed" },
      {
        error: "gateway timed out",
        operation: "job_terminal_reconciliation",
        status: "failed",
      },
    ]),
  ).toEqual([
    {
      detail: "gateway timed out",
      text: expect.stringContaining("may still look unfinished"),
    },
  ]);
});

/* Team ---------------------------------------------------------------------- */

const OLGA: OperatorView = {
  created_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
  disabled_at: null,
  id: "olga-id",
  role: "operator",
  scopes: [...defaultPermissions("operator")],
  session_refresh_ttl_secs: 365 * 86_400,
  status: "active",
  totp_enabled: false,
  username: "olga",
} as OperatorView;

test("the role defaults are the ones of the control plane", () => {
  expect(defaultPermissions("admin")).toEqual(["*"]);
  expect(defaultPermissions("viewer")).toEqual(["fleet:read"]);
  expect([...defaultPermissions("operator")].sort()).toEqual([
    "audit:read",
    "backups:read",
    "backups:write",
    "config:read",
    "config:write",
    "fleet:read",
    "history:write",
    "integrations:read",
    "integrations:write",
    "inventory:write",
    "jobs:read",
    "jobs:write",
    "network:read",
    "network:write",
    "schedules:read",
    "schedules:write",
    "sharing:read",
    "sharing:write",
    "templates:read",
    "templates:write",
    "terminal:read",
  ]);
});

test("changing something includes seeing it", () => {
  const jobs = PERMISSION_AREAS.find((area) => area.change === "jobs:write")!;
  expect(withPermission([], jobs, "change", true).sort()).toEqual([
    "jobs:read",
    "jobs:write",
  ]);
  expect(withPermission(["jobs:read", "jobs:write"], jobs, "change", false)).toEqual(
    ["jobs:read"],
  );
  expect(withPermission(["jobs:read", "jobs:write"], jobs, "view", false)).toEqual(
    [],
  );
  expect(hasPermission(["*"], "jobs:write")).toBe(true);
  expect(hasPermission(["jobs:read"], "jobs:write")).toBe(false);
});

test("permissions this console does not know are kept and named", () => {
  expect(unnamedPermissions(["fleet:read", "future:write", "*"])).toEqual([
    "future:write",
  ]);
  expect(describePermissions("operator", OLGA.scopes)).toBe("Role default");
  expect(describePermissions("operator", ["*"])).toBe("Everything");
  expect(describePermissions("operator", ["fleet:read", "jobs:write"])).toBe(
    "Chosen one by one: 2 of 12 areas",
  );
});

test("a new role brings its own defaults", () => {
  const draft = newAccessDraft("viewer");
  expect(accessChange(draft)).toEqual({
    role: "viewer",
    // Empty means "the defaults of the role" to the control plane.
    scopes: [],
    sessionRefreshTtlSecs: 365 * 86_400,
  });
  const admin = withRole(draft, "admin");
  expect(admin.days).toBe("30");
  expect(withRole(admin, "operator").days).toBe("365");
  // A length somebody typed stays.
  expect(withRole({ ...draft, days: "7" }, "admin").days).toBe("7");
  // Only an admin can hold everything.
  expect(
    withRole({ chosen: ["*", "future:write"], days: "30", role: "admin" }, "operator")
      .chosen,
  ).toEqual(["future:write"]);
});

test("editing an account starts from what it has", () => {
  const draft = accessDraftOf(OLGA);
  expect(draft).toEqual({ chosen: null, days: "365", role: "operator" });
  expect(sameAccess(draft, accessDraftOf(OLGA))).toBe(true);
  const narrow = accessDraftOf({ ...OLGA, scopes: ["jobs:read", "fleet:read"] });
  expect(narrow.chosen).toEqual(["jobs:read", "fleet:read"]);
  expect(
    sameAccess(narrow, { ...narrow, chosen: ["fleet:read", "jobs:read"] }),
  ).toBe(true);
  expect(sameAccess(narrow, draft)).toBe(false);
  // An empty list would silently mean the defaults.
  expect(accessProblems({ ...narrow, chosen: [] })).toEqual({
    permissions: "Choose at least one permission.",
  });
  for (const days of ["0", "3651", "1.5", ""]) {
    expect(accessProblems({ ...draft, days }).days, days).toContain("1 to 3650");
  }
});

test("made-up passwords are long, random and easy to read out", () => {
  const passwords = Array.from({ length: 200 }, createPassword);
  expect(new Set(passwords).size).toBe(200);
  for (const password of passwords) {
    expect(password).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    expect(password).not.toMatch(/[lIO01]/);
    expect(password.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
  }
});

/* Sessions ------------------------------------------------------------------ */

const NOW = Date.parse("2026-06-02T12:00:00Z");

function session(change: Partial<OperatorSessionRecord>): OperatorSessionRecord {
  return {
    created_at: "2026-06-01T12:00:00Z",
    current: false,
    expires_at: "2026-06-02T12:10:00Z",
    id: "session-1",
    operator_id: OLGA.id,
    operator_role: "operator",
    operator_username: "olga",
    refresh_expires_at: "2027-06-01T12:00:00Z",
    revoked: false,
    revoked_at: null,
    ...change,
  } as OperatorSessionRecord;
}

test("a session is described by whether it can still be used", () => {
  const label = (change: Partial<OperatorSessionRecord>) =>
    sessionState(session(change), NOW).label;
  expect(label({})).toBe("Active");
  expect(label({ current: true })).toBe("This browser");
  expect(label({ expires_at: "2026-06-02T11:00:00Z" })).toBe("Idle");
  expect(label({ refresh_expires_at: "2026-06-02T11:00:00Z" })).toBe("Expired");
  expect(label({ revoked: true })).toBe("Ended");
  // The database writes times with a space and a short offset.
  expect(
    isSessionUsable(
      session({ refresh_expires_at: "2026-06-02 11:59:59.5+00" }),
      NOW,
    ),
  ).toBe(false);
  expect(
    isSessionUsable(session({ refresh_expires_at: "2026-06-02 12:00:01+00" }), NOW),
  ).toBe(true);
});

function attempt(
  time: string,
  change: Partial<OperatorAuthEventRecord> = {},
): OperatorAuthEventRecord {
  return {
    created_at: `2026-06-02 ${time}+00`,
    id: time,
    operator_id: OLGA.id,
    reason: null,
    remote_ip: "198.51.100.7",
    result: "success",
    session_id: null,
    user_agent: null,
    username: "olga",
    ...change,
  } as OperatorAuthEventRecord;
}

test("sign-ins are matched to accounts, also failed ones by name", () => {
  const access = accessByOperator(
    [OLGA],
    [
      session({ id: "old" }),
      session({ created_at: "2026-06-02 11:00:00+00", id: "new" }),
      session({ id: "ended", revoked: true }),
      session({ id: "other", operator_id: "somebody-else" }),
    ],
    [
      attempt("09:00:00"),
      attempt("10:00:00", {
        operator_id: null,
        reason: "bad_password",
        result: "failure",
      }),
      attempt("08:00:00"),
    ],
    NOW,
  ).get(OLGA.id)!;
  expect(access.sessions.map(({ id }) => id)).toEqual(["new", "old"]);
  expect(access.events.map(({ id }) => id)).toEqual([
    "10:00:00",
    "09:00:00",
    "08:00:00",
  ]);
  expect(access.lastSignIn?.id).toBe("09:00:00");
});

test("a session shows where its sign-in came from", () => {
  const chrome =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";
  const byId = signInsBySession([
    attempt("09:00:00", { session_id: "session-1", user_agent: chrome }),
    attempt("08:00:00", { remote_ip: "10.0.0.1", session_id: "session-1" }),
    attempt("10:00:00", { result: "failure", session_id: "session-1" }),
  ]);
  expect(signInOrigin(byId.get("session-1"))).toBe(
    "198.51.100.7, Chrome on a computer",
  );
  // A session that renewed itself has no record of its own.
  expect(signInOrigin(byId.get("session-2"))).toBeNull();
  expect(deviceLabel("Mozilla/5.0 (iPhone) Safari/605")).toBe("Safari on a phone");
  expect(deviceLabel("curl/8.5.0")).toBe("curl");
  expect(deviceLabel(null)).toBeNull();
});

test("repeated failures are counted instead of listed", () => {
  const wrong = { reason: "bad_password", result: "failure" };
  const groups = groupSignIns([
    attempt("12:00:00", wrong),
    attempt("11:00:00", wrong),
    attempt("10:00:00", { ...wrong, remote_ip: "10.0.0.1" }),
    attempt("09:00:00"),
    attempt("08:00:00"),
  ]);
  expect(groups.map(({ count, event }) => [event.id, count])).toEqual([
    ["12:00:00", 2],
    ["10:00:00", 1],
    ["09:00:00", 1],
    ["08:00:00", 1],
  ]);
  expect(signInResult(attempt("12:00:00", wrong))).toEqual({
    label: "Wrong password",
    tone: "warn",
  });
  expect(signInResult(attempt("12:00:00", { result: "throttled" })).tone).toBe(
    "bad",
  );
});
