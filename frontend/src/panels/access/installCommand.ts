import type { OperatorPreferences } from "../../types";

export type InstallMode = OperatorPreferences["agent_install_mode"];

export const INSTALL_MODES: ReadonlyArray<{
  /** What to do with the command, and what it leads to. */
  detail: string;
  label: string;
  value: InstallMode;
}> = [
  {
    detail: "Run it as root. The agent starts now and with the server.",
    label: "System service",
    value: "root",
  },
  {
    detail:
      "Run it as the user the agent should work as. It becomes a service of that user.",
    label: "User service",
    value: "user",
  },
  {
    detail:
      "Puts the files into the current folder and starts nothing. For servers without systemd.",
    label: "Files only",
    value: "staged",
  },
];

/** Starts an agent that was installed as files only. */
export const FOREGROUND_COMMAND =
  'env VPSMAN_AGENT_STATE_DIR="$PWD/vpsman-agent/state" ' +
  '"$PWD/vpsman-agent/bin/vpsman-agent" ' +
  '--config "$PWD/vpsman-agent/config/agent.toml" run';

/** Makes room for a new installation as files only, and keeps the old one. */
export const SET_ASIDE_COMMAND = 'mv vpsman-agent "vpsman-agent.$(date +%s)"';

const INSTALL_SCRIPT_URL =
  "https://raw.githubusercontent.com/mnihyc/vpsman/main/deploy/install-agent.sh";
const CURL_FLAGS = "-fL --retry 2 --connect-timeout 5 --max-time 30";

/**
 * One line that downloads the installer and runs it with this server's
 * identity. It contains the private key, so it must never be stored, logged
 * or shown anywhere but in the install step.
 */
export function buildInstallCommand({
  clientId,
  gatewayEntries,
  gatewayPublicKeyHex,
  mode,
  privateKeyHex,
  release,
}: {
  clientId: string;
  /** "name=host:port=priority", one on each line. */
  gatewayEntries: string;
  gatewayPublicKeyHex: string;
  mode: InstallMode;
  privateKeyHex: string;
  /** Tag of the agent version to install, or "latest". */
  release: string;
}): string {
  const environment = [
    ["VPSMAN_AGENT_RELEASE", release],
    ["VPSMAN_INSTALL_MODE", mode === "staged" ? "unprivileged" : mode],
    ["VPSMAN_AGENT_CLIENT_ID", clientId],
    ["VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX", privateKeyHex],
    ["VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX", gatewayPublicKeyHex],
    ["VPSMAN_GATEWAY_ENDPOINTS", gatewayEntries],
  ];
  if (mode === "staged") environment.push(["VPSMAN_AGENT_ENABLE_SERVICE", "0"]);
  return [
    'agent_install_tmp="$(mktemp -d)" &&',
    `(trap 'rm -rf -- "$agent_install_tmp"' EXIT;`,
    `curl ${CURL_FLAGS} ${shellQuote(INSTALL_SCRIPT_URL)} -o "$agent_install_tmp/install-agent.sh" &&`,
    "env",
    ...environment.map(([name, value]) => `${name}=${shellQuote(value)}`),
    'bash "$agent_install_tmp/install-agent.sh")',
  ].join(" ");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
