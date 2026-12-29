import type { PortForwardMapping, PortRange } from "./types";

const MAX_MAPPING_ITEMS = 256;

export function parsePortExpression(expression: string): PortRange[] {
  const normalized = expression.trim();
  if (!normalized) throw new Error("Enter a port, for example 443 or 8000-8010");
  const ranges = normalized.split(",").map((raw) => {
    const item = raw.trim();
    if (!item) throw new Error("There is an empty entry between two commas");
    const fields = item.split("-");
    if (fields.length > 2) throw new Error(notAPort(item));
    const start = parsePort(fields[0] ?? "", item);
    const end = fields.length === 2 ? parsePort(fields[1] ?? "", item) : start;
    if (start > end) throw new Error(`${item} ends before it starts`);
    return { start, end };
  });
  if (ranges.length > MAX_MAPPING_ITEMS) {
    throw new Error(`Use no more than ${MAX_MAPPING_ITEMS} ports or ranges`);
  }
  const sorted = [...ranges].sort((left, right) => left.start - right.start || left.end - right.end);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]!.start <= sorted[index - 1]!.end) {
      throw new Error("Some of these ports overlap");
    }
  }
  return ranges;
}

export function pairPortExpressions(
  incomingExpression: string,
  targetExpression: string,
): PortForwardMapping[] {
  const incoming = parsePortExpression(incomingExpression);
  const targets = parsePortExpression(targetExpression);
  const mappings =
    targets.length === 1 && targets[0]!.start === targets[0]!.end
      ? incoming.map((range) => ({ incoming: range, target: targets[0]! }))
      : incoming.map((range, index) => {
          if (targets.length !== incoming.length) {
            throw new Error(
              "Enter one port for all of them, or one entry for each incoming entry",
            );
          }
          return { incoming: range, target: targets[index]! };
        });
  for (const mapping of mappings) {
    const incomingSize = mapping.incoming.end - mapping.incoming.start + 1;
    const targetSize = mapping.target.end - mapping.target.start + 1;
    if (targetSize !== 1 && targetSize !== incomingSize) {
      throw new Error(
        "A range here must be as long as the incoming one, or a single port",
      );
    }
  }
  return mappings;
}

export function formatPortRange(range: PortRange): string {
  return range.start === range.end
    ? String(range.start)
    : `${range.start}-${range.end}`;
}

export function formatPortMappings(mappings: PortForwardMapping[]): string {
  return mappings
    .map(
      (mapping) =>
        `${formatPortRange(mapping.incoming)} to ${formatPortRange(mapping.target)}`,
    )
    .join(", ");
}

export function mappingsToExpressions(mappings: PortForwardMapping[]): {
  incoming: string;
  target: string;
} {
  return {
    incoming: mappings.map((mapping) => formatPortRange(mapping.incoming)).join(","),
    target: mappings.map((mapping) => formatPortRange(mapping.target)).join(","),
  };
}

function parsePort(value: string, item: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(notAPort(item));
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Ports go from 1 to 65535");
  }
  return port;
}

function notAPort(item: string): string {
  return `"${item}" is not a port or a range such as 8000-8010`;
}
