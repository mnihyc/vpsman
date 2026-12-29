import { apiGet } from "../../api";
import type { AuthSession } from "../../authSession";
import { generateNoiseKeypair } from "../../noiseKeygen";
import {
  agentIdentityPayloadHashHex,
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  type DerivedPrivilegeMaterial,
  type PrivilegeAssertion,
} from "../../privilege";
import type {
  KeyLifecycleReportView,
  UpsertAgentIdentityRequest,
} from "../../typesAccess";

export type ServerKeyPair = { privateKeyHex: string; publicKeyHex: string };

export type ServerIdentity = {
  clientId: string;
  /** Null keeps the current name when a key is replaced. */
  displayName: string | null;
  publicKeyHex: string;
  replaceExistingKey: boolean;
  tags: string[];
};

export async function createServerKeyPair(): Promise<ServerKeyPair> {
  try {
    return await generateNoiseKeypair();
  } catch {
    throw new Error(
      "This browser cannot create a key. Use a current browser, or run “vpsctl noise-keygen” and enter its public key as your own key.",
    );
  }
}

/** Signs exactly these values and returns the request that carries them. */
export async function signServerIdentity(
  identity: ServerIdentity,
  privilegeMaterial: DerivedPrivilegeMaterial,
): Promise<UpsertAgentIdentityRequest> {
  const payloadHash = await agentIdentityPayloadHashHex(identity);
  const privilegeAssertion = await buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: identity.replaceExistingKey
        ? "agent_identity.rotate"
        : "agent_identity.import",
      confirmed: true,
      resolvedTargets: [identity.clientId],
      target: identity.clientId,
      payloadHash,
    }),
    privilegeMaterial,
  });
  return {
    client_id: identity.clientId,
    client_public_key_hex: identity.publicKeyHex,
    display_name: identity.displayName,
    tags: identity.tags,
    replace_existing_key: identity.replaceExistingKey,
    confirmed: true,
    privilege_assertion: privilegeAssertion,
  };
}

export function signKeyRevocation(
  clientId: string,
  privilegeMaterial: DerivedPrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: "client_key.revoke",
      confirmed: true,
      resolvedTargets: [clientId],
      target: clientId,
    }),
    privilegeMaterial,
  });
}

/**
 * Whether the control plane has exactly this key for this server. Tells a
 * registration whose answer got lost from an ID someone else has taken.
 */
export async function isRegisteredWithKey(
  apiToken: AuthSession | null,
  clientId: string,
  publicKeyHex: string,
): Promise<boolean> {
  const [report, fingerprint] = await Promise.all([
    apiGet<KeyLifecycleReportView>("/api/v1/key-lifecycle/report", apiToken),
    publicKeyFingerprint(publicKeyHex),
  ]);
  return report.clients.some(
    (client) =>
      client.client_id === clientId &&
      client.current_public_key_sha256_hex === fingerprint,
  );
}

async function publicKeyFingerprint(publicKeyHex: string): Promise<string> {
  const key = Uint8Array.from(publicKeyHex.match(/../g) ?? [], (pair) =>
    Number.parseInt(pair, 16),
  );
  const digest = await globalThis.crypto.subtle.digest("SHA-256", key);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
