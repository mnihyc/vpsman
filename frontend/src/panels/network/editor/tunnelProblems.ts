import {
  additionalAddressLines,
  FOU_TUNNEL_KIND_DETAILS,
  MAX_TUNNEL_BANDWIDTH_MBPS,
  MAX_TUNNEL_MTU,
  MAX_TUNNEL_PLAN_NAME_BYTES,
  MIN_IPV6_TUNNEL_MTU,
  MIN_TUNNEL_BANDWIDTH_MBPS,
  MIN_TUNNEL_MTU,
} from "../../../topologyRuntime";
import { HOOK_ORDER, type TunnelHookDraft } from "../../../tunnelAdvanced";
import { otherSide, TUNNEL_SIDES } from "../../../tunnelEnds";
import type { TunnelEndpointSide } from "../../../types";
import {
  ipAddressKey,
  isIpAddress,
  isIpCidr,
  isIpv4Address,
  isIpv6Address,
  sameIpSubnet,
} from "../ipAddress";
import { TUNNEL_KIND_LABELS } from "../networkText";
import { AGENT_TUNNEL_KINDS, type TunnelPlanForm } from "../tunnelForm";
import { iproute2UnderlayFamily, isGre6Underlay } from "../tunnelPrefill";

/**
 * Everything that stops a tunnel from being saved, each at the field where it
 * can be fixed. The control plane checks the same things again.
 */
export type EditorSection =
  | "addresses"
  | "commands"
  | "path"
  | "routing"
  | "run"
  | "speed"
  | "start"
  | "type";

export type TunnelProblem = {
  field: string;
  message: string;
  section: EditorSection;
};

type Family = "ipv4" | "ipv6";
type Report = (section: EditorSection, field: string, message: string) => void;
/** What the two servers are called in messages. */
export type EndNames = Record<TunnelEndpointSide, string>;

export const extraField = (side: TunnelEndpointSide, family: Family) =>
  `extra.${side}.${family}`;

export const hookField = (side: TunnelEndpointSide, hook: string) =>
  `hook.${side}.${hook}`;

/** Problems inside the form itself, in the order of the form. */
export function formProblems(
  form: TunnelPlanForm,
  names: EndNames,
): TunnelProblem[] {
  const problems: TunnelProblem[] = [];
  const report: Report = (section, field, message) => {
    // One message per field: the first one is the one to fix first.
    if (!problems.some((problem) => problem.field === field)) {
      problems.push({ field, message, section });
    }
  };
  checkStart(form, report);
  checkRun(form, names, report);
  checkPath(form, names, report);
  checkAddresses(form, report);
  checkType(form, report);
  checkSpeed(form, report);
  if (form.ospfEnabled) checkRouting(form, report);
  if (form.runtimeManager === "agent_builtin") checkHooks(form, report);
  return problems;
}

function checkStart(form: TunnelPlanForm, report: Report) {
  if (!form.leftClientId) report("start", "leftClientId", "Choose a server");
  if (!form.rightClientId) report("start", "rightClientId", "Choose a server");
  if (form.leftClientId && form.leftClientId === form.rightClientId) {
    report("start", "rightClientId", "Choose another server for the other end");
  }
  if (!form.name.trim()) {
    report("start", "name", "Give the tunnel a name");
  } else if (byteLength(form.name) > MAX_TUNNEL_PLAN_NAME_BYTES) {
    report("start", "name", "This name is too long, use 128 characters or fewer");
  }
  if (!form.interfaceName.trim()) {
    report("start", "interfaceName", "Give the interface a name");
  } else if (!/^[A-Za-z0-9_.-]{1,15}$/.test(form.interfaceName.trim())) {
    report(
      "start",
      "interfaceName",
      "Use 1 to 15 letters, numbers, dots, hyphens or underscores",
    );
  }
}

function checkRun(form: TunnelPlanForm, names: EndNames, report: Report) {
  if (
    form.runtimeManager === "agent_builtin" &&
    !AGENT_TUNNEL_KINDS.includes(form.kind)
  ) {
    report(
      "run",
      "runtimeManager",
      `vpsman cannot run ${TUNNEL_KIND_LABELS[form.kind]} tunnels itself. Use your own script, or only watch it`,
    );
  }
  if (form.runtimeManager === "custom_adapter") {
    for (const side of TUNNEL_SIDES) {
      if (!form[`${side}RuntimeDefinitionId`]) {
        report(
          "run",
          `${side}RuntimeDefinitionId`,
          `Choose the script for ${names[side]}`,
        );
      }
    }
  }
}

/** WireGuard picks its source address through routing, so none is sent. */
export function choosesSource(form: TunnelPlanForm): boolean {
  return !(
    form.runtimeManager === "agent_builtin" && form.kind === "wireguard"
  );
}

/** The address family the outer packets must have, when there is only one. */
export function outerFamily(form: TunnelPlanForm): Family | null {
  return form.runtimeManager === "agent_builtin"
    ? iproute2UnderlayFamily(form.kind, form.fouTunnelKind)
    : null;
}

function checkPath(form: TunnelPlanForm, names: EndNames, report: Report) {
  const family = outerFamily(form);
  const kind = TUNNEL_KIND_LABELS[form.kind];
  const openvpn =
    form.runtimeManager === "agent_builtin" && form.kind === "openvpn";
  for (const side of TUNNEL_SIDES) {
    const remoteField = `${side}RemoteUnderlay`;
    const localField = `${side}LocalUnderlay`;
    const remote = form[`${side}RemoteUnderlay`].trim();
    const local = choosesSource(form)
      ? form[`${side}LocalUnderlay`].trim()
      : "";
    if (!remote) {
      report(
        "path",
        remoteField,
        `Enter the address where ${names[side]} reaches ${names[otherSide(side)]}`,
      );
    } else if (!isIpAddress(remote)) {
      report("path", remoteField, "This is not an IP address");
    } else if (family === "ipv4" && !isIpv4Address(remote)) {
      report("path", remoteField, `${kind} needs an IPv4 address here`);
    } else if (family === "ipv6" && !isGre6Underlay(remote)) {
      report(
        "path",
        remoteField,
        "This type needs a public or private IPv6 address here, not a link-local one",
      );
    }
    if (local && !isIpAddress(local)) {
      report("path", localField, "This is not an IP address");
    } else if (family === "ipv6" && !isGre6Underlay(local)) {
      report(
        "path",
        localField,
        `This type needs the IPv6 address of ${names[side]} here, not a link-local one`,
      );
    } else if (
      local &&
      !openvpn &&
      isIpAddress(remote) &&
      isIpv4Address(local) !== isIpv4Address(remote)
    ) {
      report("path", localField, "Use IPv4 for both addresses, or IPv6 for both");
    }
  }
  if (!openvpn) return;
  const listener = form.openvpnListenerSide;
  const target = form[`${otherSide(listener)}RemoteUnderlay`].trim();
  if (!isIpAddress(target)) return;
  for (const side of [listener, otherSide(listener)]) {
    const local = form[`${side}LocalUnderlay`].trim();
    if (
      local &&
      isIpAddress(local) &&
      isIpv4Address(local) !== isIpv4Address(target)
    ) {
      report(
        "path",
        `${side}LocalUnderlay`,
        `Use the same kind of address as ${target}`,
      );
    }
  }
}

function checkAddresses(form: TunnelPlanForm, report: Report) {
  if (!form.includeIpv4 && !form.includeIpv6) {
    report("addresses", "includeIpv4", "Choose IPv4, IPv6 or both");
  }
  if (form.includeIpv4) checkPair(form, "ipv4", report);
  if (form.includeIpv6) checkPair(form, "ipv6", report);
  checkExtraAddresses(form, report);
}

const FAMILIES = {
  ipv4: { bits: 32, is: isIpv4Address, label: "IPv4" },
  ipv6: { bits: 128, is: isIpv6Address, label: "IPv6" },
} as const;

function checkPair(form: TunnelPlanForm, family: Family, report: Report) {
  const { bits, is, label } = FAMILIES[family];
  const suffix = family === "ipv4" ? "Ipv4" : "Ipv6";
  const left = form[`left${suffix}`];
  const right = form[`right${suffix}`];
  for (const [side, value] of [
    ["left", left],
    ["right", right],
  ] as const) {
    if (!value.trim()) {
      report("addresses", `${side}${suffix}`, `Enter an ${label} address, or let vpsman pick free ones`);
    } else if (!is(value)) {
      report("addresses", `${side}${suffix}`, `This is not an ${label} address`);
    }
  }
  const prefixField = `${family}Prefix`;
  const prefix = form[`${family}Prefix`];
  const prefixOk = isWhole(prefix, 0, bits);
  if (!prefixOk) report("addresses", prefixField, wholeText(0, bits));
  if (is(left) && is(right)) {
    if (left.trim() === right.trim()) {
      report("addresses", `right${suffix}`, "Both ends need their own address");
    } else if (prefixOk && !sameIpSubnet(left, right, Number(prefix), bits)) {
      report(
        "addresses",
        `right${suffix}`,
        `With /${Number(prefix)} the two addresses are not in the same network`,
      );
    }
  }
  const pool = form[`${family}Pool`];
  if (pool.trim() && !isIpCidr(pool, bits)) {
    report(
      "addresses",
      `${family}Pool`,
      `Write a network such as ${family === "ipv4" ? "10.255.0.0/16" : "fd00:255::/64"}`,
    );
  }
}

function checkExtraAddresses(form: TunnelPlanForm, report: Report) {
  const seen = new Set<string>();
  for (const [enabled, left, right, bits] of [
    [form.includeIpv4, form.leftIpv4, form.rightIpv4, 32],
    [form.includeIpv6, form.leftIpv6, form.rightIpv6, 128],
  ] as const) {
    if (!enabled) continue;
    for (const address of [left, right]) {
      const key = ipAddressKey(address, bits);
      if (key) seen.add(key);
    }
  }
  for (const side of TUNNEL_SIDES) {
    for (const family of ["ipv4", "ipv6"] as const) {
      const { bits, label } = FAMILIES[family];
      const lines = form.additionalAddresses[side][family].split(/\r?\n/);
      lines.forEach((raw, index) => {
        const line = raw.trim();
        if (!line) return;
        const [address, prefix = ""] = line.split("/");
        if (!isIpCidr(line, bits) || !/^\d+$/.test(prefix)) {
          report(
            "addresses",
            extraField(side, family),
            `Line ${index + 1} is not an ${label} address with a prefix, such as ${family === "ipv4" ? "192.0.2.10/32" : "fd00::10/128"}`,
          );
          return;
        }
        const key = ipAddressKey(address, bits);
        if (!key) return;
        if (seen.has(key)) {
          report(
            "addresses",
            extraField(side, family),
            `Line ${index + 1}: this tunnel already has ${address}`,
          );
        }
        seen.add(key);
      });
    }
  }
}

function checkType(form: TunnelPlanForm, report: Report) {
  const builtin = form.runtimeManager === "agent_builtin";
  const port = (field: keyof TunnelPlanForm) => {
    if (!isWhole(String(form[field]), 1, 65_535)) {
      report("type", field, wholeText(1, 65_535));
    }
  };
  if (form.kind === "fou" && form.runtimeManager !== "external_observed") {
    port("fouPort");
    port("fouPeerPort");
    if (builtin) {
      const details = FOU_TUNNEL_KIND_DETAILS[form.fouTunnelKind];
      const uses = (family: Family) =>
        form[family === "ipv4" ? "includeIpv4" : "includeIpv6"] ||
        TUNNEL_SIDES.some(
          (side) =>
            additionalAddressLines(form.additionalAddresses[side][family])
              .length > 0,
        );
      if (uses("ipv4") && !details.ipv4) {
        report(
          "type",
          "fouTunnelKind",
          "SIT carries only IPv6. Remove the IPv4 addresses or choose GRE",
        );
      } else if (uses("ipv6") && !details.ipv6) {
        report(
          "type",
          "fouTunnelKind",
          "IPIP carries only IPv4. Remove the IPv6 addresses or choose GRE",
        );
      }
    }
  }
  if (form.kind === "wireguard" && builtin) {
    port("wireguardLeftListenPort");
    port("wireguardRightListenPort");
    for (const field of [
      "wireguardLeftKeepaliveSecs",
      "wireguardRightKeepaliveSecs",
    ] as const) {
      if (!isWhole(form[field], 0, 65_535)) {
        report("type", field, wholeText(0, 65_535));
      }
    }
  }
  if (form.kind === "openvpn" && builtin) port("openvpnPort");
}

/** IPv6 does not work below 1,280 bytes. */
function smallestMtu(
  form: TunnelPlanForm,
  side: TunnelEndpointSide,
): number {
  return form.includeIpv6 ||
    form.kind === "sit" ||
    additionalAddressLines(form.additionalAddresses[side].ipv6).length > 0
    ? MIN_IPV6_TUNNEL_MTU
    : MIN_TUNNEL_MTU;
}

function checkSpeed(form: TunnelPlanForm, report: Report) {
  if (
    !isWhole(
      form.bandwidthMbps,
      MIN_TUNNEL_BANDWIDTH_MBPS,
      MAX_TUNNEL_BANDWIDTH_MBPS,
    )
  ) {
    report(
      "speed",
      "bandwidthMbps",
      wholeText(MIN_TUNNEL_BANDWIDTH_MBPS, MAX_TUNNEL_BANDWIDTH_MBPS),
    );
  }
  if (form.runtimeManager === "agent_builtin") {
    for (const side of TUNNEL_SIDES) {
      const smallest = smallestMtu(form, side);
      if (!isWhole(form[`${side}Mtu`], smallest, MAX_TUNNEL_MTU)) {
        report(
          "speed",
          `${side}Mtu`,
          `${wholeText(smallest, MAX_TUNNEL_MTU)}${smallest === MIN_IPV6_TUNNEL_MTU ? ", IPv6 needs at least 1,280" : ""}`,
        );
      }
    }
  }
  if (form.runtimeManager === "external_observed") return;
  for (const field of ["ingressMbps", "egressMbps"] as const) {
    const value = form[field].trim();
    if (value && !isMegabitLimit(value)) {
      report(
        "speed",
        field,
        "Enter 0.064 to 1,000 in steps of 0.001, or leave it empty for no limit",
      );
    }
  }
  if (form.burstKb.trim() && !isWhole(form.burstKb, 1, 1_048_576)) {
    report("speed", "burstKb", wholeText(1, 1_048_576));
  }
}

function isMegabitLimit(value: string): boolean {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(value)) return false;
  const parsed = Number(value);
  const kbps = parsed * 1_000;
  return (
    parsed >= 0.064 &&
    parsed <= 1_000 &&
    Math.abs(kbps - Math.round(kbps)) <= 0.000_001
  );
}

function checkRouting(form: TunnelPlanForm, report: Report) {
  const between = (field: keyof TunnelPlanForm, min: number, max: number) => {
    const value = String(form[field]);
    const parsed = Number(value);
    if (!value.trim() || !(parsed >= min && parsed <= max)) {
      report(
        "routing",
        field,
        `Enter a number from ${min.toLocaleString()} to ${max.toLocaleString()}`,
      );
    }
  };
  const whole = (field: keyof TunnelPlanForm, min: number, max: number) => {
    if (!isWhole(String(form[field]), min, max)) {
      report("routing", field, wholeText(min, max));
    }
  };
  between("plannedLatencyMs", 0, 60_000);
  between("packetLossPercent", 0, 100);
  between("preference", 0.1, 100);
  whole("costFloor", 1, 65_535);
  for (const side of TUNNEL_SIDES) {
    if (!isNumber(form[`${side}CostOffset`])) {
      report("routing", `${side}CostOffset`, "Enter a number, it may be negative");
    }
    const multiplier = form[`${side}CostMultiplier`];
    if (!isNumber(multiplier) || Number(multiplier) <= 0) {
      report("routing", `${side}CostMultiplier`, "Enter a number above 0");
    }
  }
  whole("minCostDelta", 1, 65_535);
  whole("healthyWindows", 1, 10);
  for (const field of [
    "latencyWeight",
    "lossWeight",
    "bandwidthWeight",
    "preferenceBias",
  ] as const) {
    if (!isNumber(form[field]) || Number(form[field]) < 0) {
      report("routing", field, "Enter 0 or more");
    }
  }
  whole("minCost", 1, 65_535);
  whole("maxCost", 1, 65_535);
  if (Number(form.minCost) > Number(form.maxCost)) {
    report("routing", "maxCost", "This is below the lowest cost");
  }
}

function checkHooks(form: TunnelPlanForm, report: Report) {
  for (const side of TUNNEL_SIDES) {
    for (const hook of HOOK_ORDER) {
      const problem = hookProblem(form.advanced[side].hooks[hook]);
      if (problem) report("commands", hookField(side, hook), problem);
    }
  }
}

function hookProblem(command: TunnelHookDraft): string | null {
  if (!command.argv.trim()) return null;
  const argv = command.argv
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (!argv[0]?.startsWith("/")) {
    return "The first line is the full path of the program, starting with /";
  }
  if (
    argv.length > 32 ||
    argv.some((argument) => argument.includes("\0") || byteLength(argument) > 4_096)
  ) {
    return "Use at most 32 lines of at most 4,096 characters";
  }
  if (command.timeout.trim() && !isWhole(command.timeout, 1, 120)) {
    return "The time limit is a whole number from 1 to 120 seconds";
  }
  if (command.output.trim() && !isWhole(command.output, 1_024, 65_536)) {
    return "The output limit is a whole number from 1,024 to 65,536 bytes";
  }
  return null;
}

/* Numbers -------------------------------------------------------------------- */

function isWhole(value: string, min: number, max: number): boolean {
  const parsed = Number(value);
  return (
    value.trim() !== "" &&
    Number.isInteger(parsed) &&
    parsed >= min &&
    parsed <= max
  );
}

function isNumber(value: string): boolean {
  return value.trim() !== "" && Number.isFinite(Number(value));
}

function wholeText(min: number, max: number): string {
  return `Enter a whole number from ${min.toLocaleString()} to ${max.toLocaleString()}`;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}
