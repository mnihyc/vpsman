import type { OperatorPreferences } from "../../types";
import {
  gatewayAddresses,
  gatewayAddressesProblem,
  gatewayEntries,
  normalizeGatewayAddresses,
} from "./gatewayAddresses";
import type { InstallMode } from "./installCommand";
import { isKeyHex } from "./serverKeys";

/** How a new agent finds the gateway and knows that it is the right one. */
export type Connection = {
  /** "host:port", one on each line. */
  addresses: string;
  publicKeyHex: string;
};

export type ConnectionProblems = Partial<Record<keyof Connection, string>>;

export function savedConnection(
  preferences: OperatorPreferences | null,
): Connection {
  return {
    addresses: gatewayAddresses(preferences?.gateway_endpoints ?? ""),
    publicKeyHex: preferences?.gateway_server_public_key_hex ?? "",
  };
}

export function isEmptyConnection(connection: Connection): boolean {
  return !connection.addresses.trim() && !connection.publicKeyHex.trim();
}

/** What stops this connection from being used in an install command. */
export function connectionProblems(connection: Connection): ConnectionProblems {
  const problems: ConnectionProblems = {};
  const key = connection.publicKeyHex.trim();
  if (!key) {
    problems.publicKeyHex = "Enter the public key of the gateway.";
  } else if (!isKeyHex(key)) {
    problems.publicKeyHex =
      "This is not a public key. It has 64 characters, 0-9 and a-f.";
  }
  const addresses = gatewayAddressesProblem(connection.addresses);
  if (addresses) problems.addresses = addresses;
  return problems;
}

export function sameConnection(left: Connection, right: Connection): boolean {
  return (
    left.publicKeyHex.trim() === right.publicKeyHex.trim() &&
    normalizeGatewayAddresses(left.addresses) ===
      normalizeGatewayAddresses(right.addresses)
  );
}

/** What the next install command starts with, as preferences. */
export function installDefaults(
  connection: Connection,
  mode: InstallMode,
  before: OperatorPreferences | null,
) {
  return {
    agent_install_mode: mode,
    gateway_endpoints: gatewayEntries(
      connection.addresses,
      before?.gateway_endpoints ?? "",
    ),
    gateway_server_public_key_hex: connection.publicKeyHex.trim() || null,
  };
}
