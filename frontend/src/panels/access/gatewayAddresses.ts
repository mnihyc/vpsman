/**
 * Where agents find the gateway: "host:port", one on each line, in the order in
 * which they try them. The control plane and the installer write an entry as
 * "name=host:port=priority". Priorities say nothing but the order, and the name
 * only appears in the log of the agent.
 */

const LIMIT = 16;
const NAME_LIMIT = 64;

function linesOf(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** The same addresses without empty lines and spaces around them. */
export function normalizeGatewayAddresses(text: string): string {
  return linesOf(text).join("\n");
}

type Entry = { address: string; name: string; priority: number };

/** Sorted the way an agent does it. */
function entriesOf(stored: string): Entry[] {
  return linesOf(stored)
    .flatMap((entry): Entry[] => {
      const [name, address, priority] = entry.split("=");
      return address ? [{ address, name, priority: Number(priority) }] : [];
    })
    .sort(
      (left, right) =>
        left.priority - right.priority || (left.name < right.name ? -1 : 1),
    );
}

/** The addresses of the entries that are stored. */
export function gatewayAddresses(stored: string): string {
  return entriesOf(stored)
    .map(({ address }) => address)
    .join("\n");
}

/** The entries for some addresses. What was stored keeps its name. */
export function gatewayEntries(addresses: string, stored: string): string {
  if (normalizeGatewayAddresses(addresses) === gatewayAddresses(stored)) {
    return linesOf(stored).join("\n");
  }
  const names = new Map(
    entriesOf(stored).map(({ address, name }) => [address, name]),
  );
  return linesOf(addresses)
    .map((address, index) => {
      const own = address.replace(/[[\]]/g, "").slice(0, NAME_LIMIT);
      return `${names.get(address) ?? own}=${address}=${(index + 1) * 10}`;
    })
    .join("\n");
}

/** "gw.example.com:9443", or "gw.example.com:9443 and 2 more". */
export function gatewayAddressSummary(addresses: string): string {
  const [first, ...others] = linesOf(addresses);
  if (!first) return "";
  return others.length === 0 ? first : `${first} and ${others.length} more`;
}

/** The rules of the installer, so that it accepts what is offered here. */
export function gatewayAddressesProblem(addresses: string): string | null {
  const lines = linesOf(addresses);
  if (lines.length === 0) return "Enter at least one address.";
  if (lines.length > LIMIT) return `Use at most ${LIMIT} addresses.`;
  const wrong = lines.findIndex((line) => !hasValidHostAndPort(line));
  if (wrong < 0) return null;
  const problem =
    "Enter a host and a port, for example gw.example.com:9443 or [2001:db8::5]:9443.";
  return lines.length === 1 ? problem : `Line ${wrong + 1}: ${problem}`;
}

function hasValidHostAndPort(address: string): boolean {
  let host = "";
  let portText = "";
  if (address.startsWith("[")) {
    const closingBracket = address.lastIndexOf("]:");
    if (closingBracket <= 1) return false;
    host = address.slice(1, closingBracket);
    portText = address.slice(closingBracket + 2);
    if (!isIpv6(host)) return false;
  } else {
    const separator = address.lastIndexOf(":");
    if (separator <= 0) return false;
    host = address.slice(0, separator);
    portText = address.slice(separator + 1);
    if (
      host.includes(":") ||
      (/^[0-9.]+$/.test(host) ? !isIpv4(host) : !isHostname(host))
    ) {
      return false;
    }
  }
  const port = Number(portText);
  return (
    /^[0-9]+$/.test(portText) &&
    portText.length <= 5 &&
    port >= 1 &&
    port <= 65_535
  );
}

function isIpv4(value: string): boolean {
  const octets = value.split(".");
  return (
    octets.length === 4 &&
    octets.every(
      (octet) =>
        /^[0-9]{1,3}$/.test(octet) &&
        (octet.length === 1 || !octet.startsWith("0")) &&
        Number(octet) <= 255,
    )
  );
}

function isIpv6(value: string): boolean {
  if (!value.includes(":")) return false;
  let normalized = value;
  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    const ipv4Tail = normalized.slice(lastColon + 1);
    if (lastColon < 0 || !isIpv4(ipv4Tail)) return false;
    normalized = `${normalized.slice(0, lastColon)}:0:0`;
  }
  if (!/^[0-9A-Fa-f:]+$/.test(normalized)) return false;
  const isGroup = (group: string) => /^[0-9A-Fa-f]{1,4}$/.test(group);
  const compression = normalized.indexOf("::");
  if (compression >= 0) {
    if (normalized.indexOf("::", compression + 2) >= 0) return false;
    const left = normalized.slice(0, compression);
    const right = normalized.slice(compression + 2);
    if (left.endsWith(":") || right.startsWith(":")) return false;
    const groups = [
      ...(left ? left.split(":") : []),
      ...(right ? right.split(":") : []),
    ];
    return groups.length < 8 && groups.every(isGroup);
  }
  if (normalized.startsWith(":") || normalized.endsWith(":")) return false;
  const groups = normalized.split(":");
  return groups.length === 8 && groups.every(isGroup);
}

function isHostname(value: string): boolean {
  if (value.length > 253) return false;
  const normalized = value.endsWith(".") ? value.slice(0, -1) : value;
  if (
    !normalized ||
    normalized.startsWith(".") ||
    normalized.endsWith(".") ||
    normalized.includes("..")
  ) {
    return false;
  }
  return normalized
    .split(".")
    .every(
      (label) =>
        label.length <= 63 &&
        /^[0-9A-Za-z](?:[0-9A-Za-z-]*[0-9A-Za-z])?$/.test(label),
    );
}
