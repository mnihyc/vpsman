import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../errorText";
import { Button, Segmented } from "../../ui/controls";
import { CodeBlock, Notice, Status, toast } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { ConnectionFields } from "./ConnectionFields";
import { isEmptyConnection } from "./connection";
import { gatewayAddressSummary } from "./gatewayAddresses";
import {
  FOREGROUND_COMMAND,
  INSTALL_MODES,
  SET_ASIDE_COMMAND,
} from "./installCommand";
import type { FollowUpProblem } from "./serverKeys";
import type { Install, InstallTarget } from "./useInstallCommand";
import "../../ui/pages/access.css";

/** For the header, which stays in sight: has the server shown up yet? */
export function InstallState({ install }: { install: Install }) {
  const { connected, server } = install;
  return (
    <span aria-live="polite" className="accInstallState">
      {connected ? (
        <Status tone="ok">
          {server?.last_ip ? `Connected from ${server.last_ip}` : "Connected"}
        </Status>
      ) : (
        <Status pulse tone="info">
          Waiting for the server to connect
        </Status>
      )}
    </span>
  );
}

/** The one-time install command, and help if the server does not show up. */
export function InstallStep({
  install,
  target,
}: {
  install: Install;
  target: InstallTarget;
}) {
  return (
    <div className="stack">
      <FollowUpNotice problems={target.problems} />
      {target.privateKeyHex === null ? (
        <p>
          You entered your own public key, so this console does not know the
          private key and cannot build the install command. Install the agent
          with server ID <span className="code">{target.clientId}</span> and
          your private key.
        </p>
      ) : (
        <CommandPart
          again={target.replacesKey}
          install={install}
          privateKeyHex={target.privateKeyHex}
        />
      )}
      {!install.connected && (
        <NoContactYet install={install} key={target.clientId} />
      )}
    </div>
  );
}

function CommandPart({
  again,
  install,
  privateKeyHex,
}: {
  /** The server has had an agent before. */
  again: boolean;
  install: Install;
  privateKeyHex: string;
}) {
  const mode = INSTALL_MODES.find((option) => option.value === install.mode);
  // Decided once, so the fields do not fold away while they are being filled.
  const [startsIncomplete] = useState(!install.complete);
  const copyRef = useRef<HTMLButtonElement>(null);
  useEffect(() => copyRef.current?.focus(), []);
  const connectionFields = (
    <ConnectionPart install={install} quiet={startsIncomplete} />
  );
  return (
    <>
      {startsIncomplete && (
        <>
          <p>
            Where can the agent reach the gateway? This is asked only until you
            save it.
          </p>
          {connectionFields}
        </>
      )}
      <div className="stack" data-gap="sm">
        <Segmented
          label="Install as"
          onChange={install.setMode}
          options={INSTALL_MODES}
          value={install.mode}
        />
        <p>{mode?.detail}</p>
        {again && install.mode === "staged" && install.command && (
          <>
            <p>
              Stop the old agent and move its folder away first, because the
              installer does not replace it without systemd:
            </p>
            <CodeBlock wrap>{SET_ASIDE_COMMAND}</CodeBlock>
          </>
        )}
        {install.command ? (
          <>
            <div className="accCommand" onCopy={install.markCopied}>
              <CodeBlock copyLabel={null} wrap>
                {install.command}
              </CodeBlock>
            </div>
            <div className="btnRow">
              <Button
                icon={install.copied ? Check : Copy}
                onClick={() => void install.copyCommand()}
                ref={copyRef}
                variant={install.everCopied ? "default" : "primary"}
              >
                {install.copied ? "Copied" : "Copy command"}
              </Button>
              <span className="muted">
                Contains the server's private key. It is shown only now.
              </span>
            </div>
          </>
        ) : (
          <p className="muted">
            The command appears here once the connection settings are complete.
          </p>
        )}
      </div>
      {install.mode === "staged" && install.command && (
        <div className="stack" data-gap="sm">
          <p>Then start the agent in the same folder:</p>
          <CodeBlock wrap>{FOREGROUND_COMMAND}</CodeBlock>
        </div>
      )}
      <div>
        {!startsIncomplete && (
          <Disclosure
            daily="install.connection"
            label="Connection settings"
            summary={gatewayAddressSummary(install.connection.addresses)}
          >
            {connectionFields}
          </Disclosure>
        )}
        <Disclosure label="Private key only">
          <div onCopy={install.markCopied}>
            <CodeBlock wrap>{privateKeyHex}</CodeBlock>
          </div>
        </Disclosure>
      </div>
    </>
  );
}

function ConnectionPart({
  install,
  quiet,
}: {
  install: Install;
  /** Empty fields are not marked as wrong before anything was entered. */
  quiet: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const problems =
    quiet && isEmptyConnection(install.connection)
      ? {}
      : {
          addresses: install.connection.addresses.trim()
            ? install.problems.addresses
            : undefined,
          publicKeyHex: install.connection.publicKeyHex.trim()
            ? install.problems.publicKeyHex
            : undefined,
        };

  async function save() {
    setSaving(true);
    setFailure(null);
    try {
      await install.saveAsDefault();
      toast({ title: "Saved for the next servers" });
    } catch (reason) {
      setFailure(errorText(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <ConnectionFields
        connection={install.connection}
        onChange={(connection) => {
          install.setConnection(connection);
          setFailure(null);
        }}
        problems={problems}
      />
      {failure && (
        <Notice title="The connection settings were not saved" tone="bad">
          {failure}
        </Notice>
      )}
      {install.complete && !install.isDefault && (
        <div className="btnRow">
          <Button busy={saving} onClick={() => void save()}>
            Save for the next servers
          </Button>
        </div>
      )}
    </div>
  );
}

const PATIENCE_MS = 120_000;

/** What to look at when the agent stays away for too long. */
function NoContactYet({ install }: { install: Install }) {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setOverdue(true), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div aria-live="polite">
      {overdue && (
        <div className="stack" data-gap="sm">
          <p>Nothing from the server yet. On the server, check that</p>
          <ul className="accChecks">
            <li>
              the agent runs: <code>{STATUS_COMMAND[install.mode]}</code>
            </li>
            <li>
              outgoing connections to{" "}
              <code>
                {gatewayAddressSummary(install.connection.addresses) ||
                  "the gateway"}
              </code>{" "}
              are allowed.
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

const STATUS_COMMAND = {
  root: "systemctl status vpsman-agent",
  staged: "pgrep -a vpsman-agent",
  user: "systemctl --user status vpsman-agent",
} as const;

/** The change is saved; something after it was not finished. */
export function FollowUpNotice({ problems }: { problems: FollowUpProblem[] }) {
  if (problems.length === 0) return null;
  const details = problems.flatMap((problem) => problem.detail ?? []);
  return (
    <Notice title="Saved, but not everything went through" tone="warn">
      {problems.map((problem) => problem.text).join(" ")}
      {details.length > 0 && (
        <Disclosure label="Technical details">
          <CodeBlock wrap>{details.join("\n")}</CodeBlock>
        </Disclosure>
      )}
    </Notice>
  );
}
