import { useEffect, useState } from "react";
import { RELEASE_TAG } from "../../buildInfo";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { useCopy } from "../../ui/display";
import {
  type Connection,
  connectionProblems,
  installDefaults,
  sameConnection,
  savedConnection,
} from "./connection";
import { gatewayEntries } from "./gatewayAddresses";
import { buildInstallCommand, type InstallMode } from "./installCommand";
import { hasConnected, type FollowUpProblem } from "./serverKeys";

/** A server whose key was just set, and that now waits for its agent. */
export type InstallTarget = {
  clientId: string;
  name: string;
  /** The process the old key was used by, to recognize the new connection. */
  previousProcess: string | null;
  /** Kept only here, until this is closed. Null: the operator has the key. */
  privateKeyHex: string | null;
  problems: FollowUpProblem[];
  /** The server had a key before, so an old agent may still be on it. */
  replacesKey: boolean;
};

export type Install = ReturnType<typeof useInstallCommand>;

export function useInstallCommand(target: InstallTarget | null) {
  const { agents, dashboard } = useConsole();
  const confirm = useConfirm();
  const preferences = dashboard.operator?.preferences ?? null;
  const saved = savedConnection(preferences);
  const [changedConnection, setConnection] = useState<Connection | null>(null);
  const [changedMode, setMode] = useState<InstallMode | null>(null);
  const [copied, copy] = useCopy();
  const [copiedFor, setCopiedFor] = useState<string | null>(null);
  const connection = changedConnection ?? saved;
  const mode = changedMode ?? preferences?.agent_install_mode ?? "root";
  const problems = connectionProblems(connection);
  const complete = Object.keys(problems).length === 0;
  const command =
    target?.privateKeyHex && complete
      ? buildInstallCommand({
          clientId: target.clientId,
          gatewayEntries: gatewayEntries(
            connection.addresses,
            preferences?.gateway_endpoints ?? "",
          ),
          gatewayPublicKeyHex: connection.publicKeyHex.trim(),
          mode,
          privateKeyHex: target.privateKeyHex,
          release: RELEASE_TAG || "latest",
        })
      : null;
  const server = target
    ? agents.find((agent) => agent.id === target.clientId)
    : undefined;
  const connected = target
    ? hasConnected(server, target.previousProcess)
    : false;
  const everCopied = target !== null && copiedFor === target.clientId;
  const wouldLoseKey =
    Boolean(target?.privateKeyHex) && !everCopied && !connected;

  useEffect(() => {
    if (copied && target) setCopiedFor(target.clientId);
  }, [copied, target]);
  useUnsavedGuard(
    wouldLoseKey,
    "The install command has not been copied, and it cannot be shown again.",
  );

  return {
    command,
    complete,
    connected,
    connection,
    /** Asks first when the only copy of the private key would be lost. */
    async confirmLeave(): Promise<boolean> {
      if (!wouldLoseKey) return true;
      return confirm({
        cancelLabel: "Keep it open",
        confirmLabel: "Close without copying",
        detail:
          "It cannot be shown again. For a new command, use “Assign new key” on this server later.",
        run: () => undefined,
        title: "Close without copying the install command?",
        tone: "warning",
      });
    },
    copied,
    copyCommand: () => (command ? copy(command) : Promise.resolve()),
    everCopied,
    isDefault:
      preferences === null ||
      (sameConnection(connection, saved) &&
        mode === preferences.agent_install_mode),
    /** For text the operator selected and copied by hand. */
    markCopied: () => target && setCopiedFor(target.clientId),
    mode,
    problems,
    async saveAsDefault() {
      await dashboard.updateOperatorPreferences(
        installDefaults(connection, mode, preferences),
      );
    },
    server,
    setConnection,
    setMode,
  };
}
