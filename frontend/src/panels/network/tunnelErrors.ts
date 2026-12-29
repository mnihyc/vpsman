import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";
import type { TunnelProblem } from "./editor/tunnelProblems";

/** Refusals of the control plane in words, at the place where they are fixed. */

const CHANGED =
  "Someone changed this tunnel in the meantime. Look at it again and repeat what you wanted to do.";

type Refusal = {
  field?: string;
  message: string;
  section?: TunnelProblem["section"];
};

const SAVE_REFUSALS: Record<string, Refusal> = {
  gre6_requires_explicit_unicast_ipv6_underlays: {
    field: "leftLocalUnderlay",
    message:
      "This type needs IPv6 addresses for both servers, and not link-local ones.",
    section: "path",
  },
  invalid_tunnel_mtu: {
    field: "leftMtu",
    message:
      "An MTU is a whole number from 68 to 65,535. IPv6 and SIT need at least 1,280.",
    section: "speed",
  },
  invalid_tunnel_underlay_address: {
    field: "leftRemoteUnderlay",
    message: "One of the outer addresses is not valid.",
    section: "path",
  },
  tunnel_mtu_externally_owned: {
    field: "leftMtu",
    message: "vpsman does not run this tunnel, so it cannot set an MTU.",
    section: "speed",
  },
  tunnel_mtu_required: {
    field: "leftMtu",
    message: "Both servers need an MTU.",
    section: "speed",
  },
  tunnel_plan_address_conflict: {
    field: "leftIpv4",
    message: "Another tunnel already uses addresses from this network.",
    section: "addresses",
  },
  tunnel_plan_endpoint_agent_not_found: {
    field: "leftClientId",
    message:
      "One of these servers was deleted in the meantime. Choose another one.",
    section: "start",
  },
  tunnel_plan_interface_conflict: {
    field: "interfaceName",
    message: "Another tunnel already uses this interface on one of the servers.",
    section: "start",
  },
  tunnel_plan_listener_port_conflict: {
    message: "Another tunnel already uses this port on one of the servers.",
    section: "type",
  },
  tunnel_plan_name_conflict: {
    field: "name",
    message: "Another tunnel already has this name.",
    section: "start",
  },
  tunnel_plan_snapshot_stale: { message: CHANGED },
  unsupported_tunnel_kind_for_runtime_manager: {
    field: "runtimeManager",
    message:
      "vpsman cannot run this type itself. Use your own script, or only watch it.",
    section: "run",
  },
};

export function tunnelSaveRefusal(error: unknown): Refusal {
  if (error instanceof ApiResponseError) {
    const known = SAVE_REFUSALS[error.code];
    if (known) return known;
    if (error.code === "openvpn_directive_owned") {
      return { message: errorText(error), section: "type" };
    }
    if (
      error.code === "invalid_fou_address_family" ||
      error.code === "invalid_tunnel_additional_address"
    ) {
      return { message: errorText(error), section: "addresses" };
    }
  }
  return { message: errorText(error) };
}

export type AllocationRefusal = {
  message: string;
  /** Nobody has said yet which networks tunnels may use. */
  poolMissing: boolean;
};

export function allocationRefusal(error: unknown): AllocationRefusal {
  const code = error instanceof ApiResponseError ? error.code : null;
  switch (code) {
    case "ipv4_allocation_pool_required":
    case "ipv6_allocation_pool_required":
      return {
        message: `No ${code.startsWith("ipv4") ? "IPv4" : "IPv6"} network is set aside for tunnels yet. Type the addresses, or name a network here.`,
        poolMissing: true,
      };
    case "invalid_tunnel_plan_input":
      return {
        message: "The network has no free addresses left, or it is too small.",
        poolMissing: false,
      };
    case "invalid_tunnel_prefix":
      return {
        message:
          "The prefix must leave room for two addresses: up to 31 for IPv4 and up to 127 for IPv6.",
        poolMissing: false,
      };
    case "invalid_preferred_tunnel_address":
      return {
        message:
          "The addresses you typed are not valid or not in one network. Correct them, or clear both.",
        poolMissing: false,
      };
    case "tunnel_plan_address_conflict":
      return {
        message: "Another tunnel already uses addresses from this network.",
        poolMissing: false,
      };
    default:
      return { message: errorText(error), poolMissing: false };
  }
}

export function tunnelPlanDeleteError(error: unknown): string {
  return isStale(error) ? CHANGED : errorText(error);
}

export function tunnelCredentialRotationError(error: unknown): string {
  if (isStale(error)) return CHANGED;
  if (
    error instanceof ApiResponseError &&
    error.code === "tunnel_plan_builtin_credentials_not_supported"
  ) {
    return "Only WireGuard and OpenVPN tunnels that vpsman runs have keys to replace.";
  }
  return errorText(error);
}

export function tunnelConnectionAssessmentError(error: unknown): string {
  if (isStale(error)) return CHANGED;
  if (error instanceof ApiResponseError) {
    if (error.code === "tunnel_connection_assessment_requires_enabled_plan") {
      return "Turn the tunnel on before you mark it.";
    }
    if (error.code === "tunnel_connection_assessment_note_required") {
      return "Say how you know, in 500 characters or fewer.";
    }
  }
  return errorText(error);
}

function isStale(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    error.code === "tunnel_plan_snapshot_stale"
  );
}
