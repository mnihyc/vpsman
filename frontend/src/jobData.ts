import { sentence } from "./jobLabels";

/**
 * Structured results of a job, such as a list of processes, turned into facts
 * and tables. It knows nothing about single operations: the names and units
 * come from the keys, which the agents write in one consistent way.
 */

export type DataValue =
  | { kind: "bytes" | "number" | "seconds"; value: number }
  | { kind: "code" | "text" | "time"; value: string };

export type DataPart =
  | {
      facts: Array<{ label: string; value: DataValue }>;
      kind: "facts";
      title: string | null;
    }
  | {
      columns: string[];
      kind: "table";
      rows: Array<Array<DataValue | null>>;
      title: string | null;
    };

export type StructuredResult = {
  all: DataPart[];
  /** What says something: problems first, without zeros, ids and hashes. */
  main: DataPart[];
  /** `main` leaves something out. */
  shortened: boolean;
};

export type JsonObject = Record<string, unknown>;

/** Deeper levels are shown as they are; headings would only pile up. */
const DEEPEST = 3;

/** Null when the text is not structured. */
export function structuredResult(
  text: string,
  layout: "table" | "events" = "table",
): StructuredResult | null {
  const data = parsedResult(text);
  const partsFrom = (main: boolean) =>
    isObject(data)
      ? partsOf(data, null, 1, main)
      : isObjectList(data)
        ? layout === "events"
          ? data.flatMap((record, index) =>
              partsOf(
                record,
                typeof record.type === "string"
                  ? labelOf(record.type)
                  : `Event ${index + 1}`,
                1,
                main,
              ),
            )
          : tableOf(data, null, main)
        : [];
  const all = partsFrom(false);
  if (all.length === 0) return null;
  const main = partsFrom(true);
  // With nothing remarkable in it, the whole result is what there is to say.
  return main.length > 0
    ? { all, main, shortened: sizeOf(main) < sizeOf(all) }
    : { all, main: all, shortened: false };
}

function sizeOf(parts: readonly DataPart[]): number {
  return parts.reduce(
    (sum, part) =>
      sum + (part.kind === "facts" ? part.facts.length : part.columns.length),
    0,
  );
}

/** The object or list a structured result consists of. */
export function parsedResult(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function partsOf(
  record: JsonObject,
  title: string | null,
  depth: number,
  main: boolean,
): DataPart[] {
  const facts: Array<{ key: string; value: DataValue }> = [];
  const nested: DataPart[] = [];
  for (const [key, value] of Object.entries(record)) {
    // What the job was is said by the page already.
    if (depth === 1 && key === "type") continue;
    if (isObjectList(value)) {
      nested.push(...tableOf(value, labelOf(key), main));
    } else if (isObject(value) && depth < DEEPEST) {
      nested.push(...partsOf(value, labelOf(key), depth + 1, main));
    } else {
      const read = valueOf(key, value);
      if (read && !(main && isQuiet(key, value))) {
        facts.push({ key, value: read });
      }
    }
  }
  if (facts.length === 0) return nested;
  if (main) facts.sort((left, right) => rankOf(left.key) - rankOf(right.key));
  return [
    {
      facts: facts.map(({ key, value }) => ({ label: labelOf(key), value })),
      kind: "facts",
      title,
    },
    ...nested,
  ];
}

function tableOf(
  rows: readonly JsonObject[],
  title: string | null,
  main: boolean,
): DataPart[] {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter(
    (key) =>
      rows.some(
        (row) =>
          valueOf(key, row[key]) !== null &&
          !(main && isQuiet(key, row[key])),
      ),
  );
  if (keys.length === 0) return [];
  if (main) {
    // Why something failed stands beside its name, however wide the rest is.
    const [name, ...others] = [...keys].sort(
      (left, right) => nameRankOf(left) - nameRankOf(right),
    );
    others.sort((left, right) => columnRank(left, rows) - columnRank(right, rows));
    keys.splice(0, keys.length, name, ...others);
  }
  return [
    {
      columns: keys.map(labelOf),
      kind: "table",
      rows: rows.map((row) => keys.map((key) => valueOf(key, row[key]))),
      title,
    },
  ];
}

/* What matters ------------------------------------------------------------------- */

const PROBLEM = /(?:^|_)(?:error|errors|failure|message|reason|stderr|warning|warnings)$/;
const STATE = /(?:^|_)(?:result|state|status)$/;
const NAME = /(?:^|_)(?:command|interface|name|path|plan|unit)$/;
const IDENTITY = /(?:^|_)(?:digest|fingerprint|hash|id|revision|sha256|sha256_hex|uuid)$/;

/** After the problems, the states and the names. */
const DETAIL = 3;

function rankOf(key: string): number {
  if (PROBLEM.test(key)) return 0;
  return STATE.test(key) ? 1 : NAME.test(key) ? 2 : DETAIL;
}

/** The letter a system uses for the state of a process is only a detail. */
function columnRank(key: string, rows: readonly JsonObject[]): number {
  const letters = rows.every((row) => String(row[key] ?? "").length < 2);
  return STATE.test(key) && letters ? DETAIL : rankOf(key);
}

function nameRankOf(key: string): number {
  return NAME.test(key) ? 0 : 1;
}

/** Normal, or only of use to a program. */
function isQuiet(key: string, value: unknown): boolean {
  if (value === 0 || value === false) return true;
  if (IDENTITY.test(key)) return true;
  return typeof value === "object" && value !== null && !isPlainList(value);
}

/* Names ------------------------------------------------------------------------ */

const ACRONYMS: Record<string, string> = {
  cpu: "CPU",
  dns: "DNS",
  gid: "GID",
  id: "ID",
  ip: "IP",
  mtu: "MTU",
  os: "OS",
  pid: "PID",
  ppid: "parent PID",
  rss: "memory",
  sha256: "SHA-256",
  tcp: "TCP",
  tty: "TTY",
  udp: "UDP",
  uid: "UID",
  url: "URL",
};

/** Units move to the value, so "memory_bytes" is headed "Memory". */
const UNITS =
  /_(?:bytes|hex|kbps|kib|mbps|ms|percent|ratio|secs|seconds|unix)$/;

function labelOf(key: string): string {
  return words(key.replace(UNITS, ""));
}

/* Values ------------------------------------------------------------------------ */

/** Null when there is nothing to show. */
function valueOf(key: string, value: unknown): DataValue | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") {
    return { kind: "text", value: value ? "Yes" : "No" };
  }
  if (typeof value === "number") return numberOf(key, value);
  if (typeof value === "string") return textOf(key, value);
  if (isPlainList(value)) {
    return value.length > 0 ? { kind: "text", value: value.join(", ") } : null;
  }
  return { kind: "code", value: JSON.stringify(value) };
}

function numberOf(key: string, value: number): DataValue {
  const text = (value: string): DataValue => ({ kind: "text", value });
  if (/(?:^|_)bytes$/.test(key)) return { kind: "bytes", value };
  if (/_kib$/.test(key)) return { kind: "bytes", value: value * 1024 };
  if (/_(?:secs|seconds)$/.test(key)) return { kind: "seconds", value };
  if (/_ms$/.test(key)) {
    // A latency is read in milliseconds, how long something took is not.
    return value < 1000
      ? text(`${round(value)} ms`)
      : { kind: "seconds", value: value / 1000 };
  }
  if (/_mbps$/.test(key)) return text(`${round(value)} Mbps`);
  if (/_kbps$/.test(key)) {
    return text(value < 1000 ? `${value} kbps` : `${round(value / 1000)} Mbps`);
  }
  if (/_ratio$/.test(key)) return text(`${round(value * 100)}%`);
  if (/_percent$/.test(key)) return text(`${round(value)}%`);
  if (/_unix$/.test(key)) {
    return { kind: "time", value: new Date(value * 1000).toISOString() };
  }
  return { kind: "number", value: round(value) };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function textOf(key: string, value: string): DataValue {
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return { kind: "time", value };
  if (/(?:sha256|hash|_hex)/.test(key) || /^[0-9a-f]{32,}$/.test(value)) {
    return { kind: "code", value };
  }
  if (/^(?:\/|https?:)/.test(value)) return { kind: "code", value };
  return { kind: "text", value: isCode(key, value) ? words(value) : value };
}

/** "destination_exists" as a reason is a code; as a name it is a name. */
function isCode(key: string, value: string): boolean {
  return (
    /(?:^|_)(?:action|direction|kind|mode|phase|policy|probe|reason|result|source|state|status)$/.test(
      key,
    ) && /^[a-z]+(?:_[a-z0-9]+)+$/.test(value)
  );
}

function words(code: string): string {
  return sentence(
    code
      .split("_")
      .map((word) => ACRONYMS[word] ?? word)
      .join(" "),
  );
}

/* Shapes ------------------------------------------------------------------------ */

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isObjectList(value: unknown): value is JsonObject[] {
  return Array.isArray(value) && value.length > 0 && value.every(isObject);
}

function isPlainList(
  value: unknown,
): value is Array<boolean | number | string> {
  return (
    Array.isArray(value) && value.every((item) => typeof item !== "object")
  );
}
