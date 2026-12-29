export function isIpAddress(value: string): boolean {
  return isIpv4Address(value) || isIpv6Address(value);
}

export function isIpv4Address(value: string): boolean {
  const parts = value.trim().split(".");
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^\d{1,3}$/.test(part) &&
        Number(part) <= 255 &&
        (part === "0" || !part.startsWith("0")),
    )
  );
}

export function isIpv6Address(value: string): boolean {
  const address = value.trim();
  if (!address.includes(":") || !/^[0-9a-f:.]+$/i.test(address)) return false;
  try {
    new URL(`http://[${address}]/`);
    return true;
  } catch {
    return false;
  }
}

const PRIVATE_NETWORKS = [
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "fc00::/7",
  "fe80::/10",
].map((network) => network.split("/"));

/** An address that only means something inside one network. */
export function isPrivateAddress(value: string): boolean {
  const bits = isIpv4Address(value) ? 32 : 128;
  return PRIVATE_NETWORKS.some(([network, prefix]) =>
    sameIpSubnet(network, value, Number(prefix), bits),
  );
}

export function isIpCidr(value: string, bits: 32 | 128): boolean {
  const [address, prefix, ...rest] = value.trim().split("/");
  const parsedPrefix = Number(prefix);
  return (
    rest.length === 0 &&
    (bits === 32 ? isIpv4Address(address) : isIpv6Address(address)) &&
    Number.isInteger(parsedPrefix) &&
    parsedPrefix >= 0 &&
    parsedPrefix <= bits
  );
}

export function sameIpSubnet(
  left: string,
  right: string,
  prefix: number,
  bits: 32 | 128,
): boolean {
  const leftValue = ipAddressValue(left, bits);
  const rightValue = ipAddressValue(right, bits);
  if (leftValue === null || rightValue === null || prefix < 0 || prefix > bits)
    return false;
  const hostBits = BigInt(bits - prefix);
  return leftValue >> hostBits === rightValue >> hostBits;
}

export function ipAddressValue(value: string, bits: 32 | 128): bigint | null {
  if (bits === 32) {
    if (!isIpv4Address(value)) return null;
    return value
      .trim()
      .split(".")
      .reduce((result, part) => (result << 8n) + BigInt(part), 0n);
  }
  return ipv6AddressValue(value);
}

export function ipv6AddressValue(value: string): bigint | null {
  let address = value.trim().toLowerCase();
  const ipv4Tail = address.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (ipv4Tail) {
    const ipv4 = ipAddressValue(ipv4Tail, 32);
    if (ipv4 === null) return null;
    address = `${address.slice(0, -ipv4Tail.length)}${((ipv4 >> 16n) & 0xffffn).toString(16)}:${(ipv4 & 0xffffn).toString(16)}`;
  }
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (
    (halves.length === 1 && missing !== 0) ||
    (halves.length === 2 && missing < 1)
  )
    return null;
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => "0"),
    ...right,
  ];
  if (
    groups.length !== 8 ||
    groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))
  )
    return null;
  return groups.reduce(
    (result, group) => (result << 16n) + BigInt(`0x${group}`),
    0n,
  );
}

export function ipAddressKey(value: string, bits: 32 | 128): string | null {
  const parsed = ipAddressValue(value, bits);
  return parsed === null ? null : `${bits}:${parsed.toString(16)}`;
}
