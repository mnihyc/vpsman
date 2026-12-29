import { ApiResponseError } from "../../api";
import { parseServerChoice, serverChoiceExpression } from "../../serverChoice";
import { selectorExpressionForClientIds } from "../../searchExpression";

/**
 * A preview for many servers fails as a whole and does not say which server is
 * the reason. These are the failures where one server can block all others,
 * with what is wrong there.
 */
const ONE_SERVER_BLOCKS: Record<string, string> = {
  runtime_config_bulk_patch_field_forbidden:
    "Tunnels there need one of these settings as it is, or one that was saved there earlier.",
  runtime_config_bulk_stored_override_invalid:
    "What is saved there cannot be read. Open its settings to repair it.",
  runtime_config_override_invalid:
    "The new values do not fit the ones that are saved there.",
};

export function mayBeOneServer(error: unknown): error is ApiResponseError {
  return error instanceof ApiResponseError && error.code in ONE_SERVER_BLOCKS;
}

export type Blocker = { clientId: string; reason: string };

/**
 * Halves the list until the servers that fail on their own are left, which
 * takes a few previews instead of one per server.
 */
export async function findBlockers(
  clientIds: readonly string[],
  preview: (clientIds: string[]) => Promise<unknown>,
): Promise<Blocker[]> {
  if (clientIds.length === 0) return [];
  try {
    await preview([...clientIds]);
    return [];
  } catch (error) {
    if (!mayBeOneServer(error)) throw error;
    if (clientIds.length === 1) {
      return [{ clientId: clientIds[0], reason: ONE_SERVER_BLOCKS[error.code] }];
    }
  }
  const middle = Math.ceil(clientIds.length / 2);
  return [
    ...(await findBlockers(clientIds.slice(0, middle), preview)),
    ...(await findBlockers(clientIds.slice(middle), preview)),
  ];
}

/** The same choice without these servers. */
export function withoutServers(
  expression: string,
  clientIds: readonly string[],
): string {
  const choice = parseServerChoice(expression);
  if (!choice) {
    return `(${expression}) && !(${selectorExpressionForClientIds([...clientIds])})`;
  }
  return serverChoiceExpression({
    ...choice,
    except: choice.all || choice.tags.length > 0
      ? [...choice.except, ...clientIds]
      : choice.except,
    servers: choice.servers.filter((id) => !clientIds.includes(id)),
  });
}
