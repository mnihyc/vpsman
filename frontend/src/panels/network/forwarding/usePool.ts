import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import { parsePortExpression } from "../../../portForwarding";
import {
  literalIpFamily,
  newUpstream,
  normalizedIp,
  type PoolDraft,
  type PortForwardPoolOptions,
  type UpstreamDraft,
} from "../../../portForwardPools";
import type { PortForwardProtocol, ResolveHostnameResponse } from "../../../types";
import { plural } from "../networkText";
import { plainHostname } from "./describeForward";

export type PoolCandidate = {
  address: string;
  family: "ipv4" | "ipv6";
  /** Already in the list under this name. */
  known: boolean;
  /** Part of the answer. A known address may be missing from it. */
  returned: boolean;
};

/** A name that is being looked up, or whose addresses are being chosen. */
export type PoolLookup = {
  busy: boolean;
  candidates: PoolCandidate[];
  error: string | null;
  family: "ipv4" | "ipv6";
  hostname: string;
  rowId: string;
  selected: string[];
  /** New addresses take ports, weight and the rest from this row. */
  templateId: string;
  truncated: boolean;
};

/** Edits the list of target addresses, including names with many addresses. */
export function usePool({
  draft,
  onChange,
  onChoosing,
  options,
  protocol,
}: {
  draft: PoolDraft;
  onChange: (draft: PoolDraft) => void;
  /** True while addresses are being chosen, so that nothing is saved yet. */
  onChoosing: (choosing: boolean) => void;
  options: PortForwardPoolOptions;
  protocol: PortForwardProtocol;
}) {
  const { resolvePortForwardHostname } = useConsole().dashboard;
  const [lookup, setLookup] = useState<PoolLookup | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const generation = useRef(0);

  // Another kind of rule may not take these addresses, so the answer is void.
  useEffect(() => {
    generation.current += 1;
    setLookup(null);
    return () => {
      generation.current += 1;
    };
  }, [options.mode, protocol]);
  const choosing = lookup !== null;
  useEffect(() => {
    onChoosing(choosing);
    return () => onChoosing(false);
  }, [choosing, onChoosing]);

  /** The rows the lookup is about: the one it started from and its siblings. */
  function lookupRows(value: PoolLookup, rows = draft.upstreams) {
    const origin = rows.find((row) => row.id === value.rowId);
    return rows.filter(
      (row) =>
        row.id === value.rowId ||
        (origin?.hostname &&
          plainHostname(row.hostname ?? "") === value.hostname),
    );
  }

  function cancelLookup() {
    generation.current += 1;
    setLookup(null);
  }

  function changeRow(id: string, values: Partial<UpstreamDraft>) {
    setNotice(null);
    if (
      ("address" in values || "ports" in values) &&
      lookup &&
      lookupRows(lookup).some((row) => row.id === id)
    ) {
      cancelLookup();
    }
    onChange({
      ...draft,
      upstreams: draft.upstreams.map((row) =>
        row.id === id ? { ...row, ...values } : row,
      ),
    });
  }

  function removeRows(ids: readonly string[]) {
    if (lookup && lookupRows(lookup).some((row) => ids.includes(row.id))) {
      cancelLookup();
    }
    setNotice(null);
    onChange({
      ...draft,
      upstreams: draft.upstreams.filter((row) => !ids.includes(row.id)),
    });
  }

  function addRow() {
    setNotice(null);
    onChange({ ...draft, upstreams: [...draft.upstreams, newUpstream()] });
  }

  async function startLookup(row: UpstreamDraft) {
    const hostname = plainHostname(row.hostname || row.address);
    generation.current += 1;
    const ticket = generation.current;
    setNotice(null);
    setLookup({
      busy: true,
      candidates: [],
      error: null,
      family: "ipv4",
      hostname,
      rowId: row.id,
      selected: [],
      templateId: row.id,
      truncated: false,
    });
    try {
      const answer = await resolvePortForwardHostname(hostname, options.mode);
      if (ticket !== generation.current) return;
      const { upstreams } = latest.current;
      const origin = upstreams.find((item) => item.id === row.id);
      if (
        !origin ||
        origin.address !== row.address ||
        origin.ports !== row.ports
      ) {
        return;
      }
      const siblings = row.hostname
        ? upstreams.filter(
            (item) =>
              plainHostname(item.hostname ?? "") === hostname &&
              literalIpFamily(item.address),
          )
        : [];
      const knownAddresses = new Set(
        siblings.map((item) => normalizedIp(item.address)),
      );
      const candidates = new Map<string, PoolCandidate>();
      for (const item of answer.candidates) {
        const family = literalIpFamily(item.address);
        if (!family) continue;
        const address = normalizedIp(item.address);
        candidates.set(address, {
          address,
          family,
          known: knownAddresses.has(address),
          returned: true,
        });
      }
      for (const address of knownAddresses) {
        if (!candidates.has(address)) {
          candidates.set(address, {
            address,
            family: literalIpFamily(address)!,
            known: true,
            returned: false,
          });
        }
      }
      // One list holds one family, set by the addresses it already has.
      const fixedFamily = options.mixedFamilies
        ? null
        : (upstreams
            .map((item) => literalIpFamily(item.address))
            .find(Boolean) ?? null);
      const usable = [...candidates.values()].filter(
        (item) => item.known || !fixedFamily || item.family === fixedFamily,
      );
      setLookup({
        busy: false,
        candidates: usable,
        error: null,
        family: fixedFamily ?? usable[0]?.family ?? "ipv4",
        hostname,
        rowId: row.id,
        selected: [...knownAddresses],
        templateId: row.id,
        truncated: Boolean(
          (answer as ResolveHostnameResponse & { truncated?: boolean })
            .truncated,
        ),
      });
    } catch (error) {
      if (ticket !== generation.current) return;
      setLookup((value) =>
        value ? { ...value, busy: false, error: errorText(error) } : null,
      );
    }
  }

  /** A new address must not claim a target that another row already has. */
  function isTaken(candidate: PoolCandidate): boolean {
    if (!lookup || candidate.known) return false;
    const template = draft.upstreams.find((row) => row.id === lookup.templateId);
    if (!template) return false;
    return draft.upstreams.some((other) => {
      if (
        other.id === lookup.rowId ||
        normalizedIp(other.address) !== candidate.address
      ) {
        return false;
      }
      try {
        return parsePortExpression(other.ports).some((left) =>
          parsePortExpression(template.ports).some(
            (right) => left.start <= right.end && right.start <= left.end,
          ),
        );
      } catch {
        return false;
      }
    });
  }

  const shownCandidates = lookup
    ? lookup.candidates.filter(
        (candidate) =>
          options.mixedFamilies ||
          candidate.family === lookup.family ||
          candidate.known,
      )
    : [];

  function applyLookup() {
    if (!lookup || lookup.busy || lookup.error) return;
    const origin = draft.upstreams.find((row) => row.id === lookup.rowId);
    const template = draft.upstreams.find((row) => row.id === lookup.templateId);
    if (!origin || !template) return;
    const selected = new Set(lookup.selected);
    const rows = lookupRows(lookup);
    const present = new Set(
      rows
        .filter((row) => literalIpFamily(row.address))
        .map((row) => normalizedIp(row.address)),
    );
    const added = [...selected]
      .filter((address) => !present.has(address))
      .map((address) =>
        newUpstream({
          ...template,
          address,
          hostname: lookup.hostname,
          id: crypto.randomUUID(),
        }),
      );
    const ids = new Set(rows.map((row) => row.id));
    const removed = rows.filter(
      (row) =>
        literalIpFamily(row.address) && !selected.has(normalizedIp(row.address)),
    ).length;
    onChange({
      ...draft,
      upstreams: draft.upstreams.flatMap((row) => [
        ...(!ids.has(row.id) || selected.has(normalizedIp(row.address))
          ? [row]
          : []),
        ...(row.id === origin.id ? added : []),
      ]),
    });
    setNotice(
      [
        added.length > 0 && `${plural(added.length, "address", "addresses")} added`,
        removed > 0 && `${removed} removed`,
      ]
        .filter(Boolean)
        .join(", ") || "The list stays as it was",
    );
    setLookup(null);
  }

  return {
    addRow,
    applyLookup,
    cancelLookup,
    changeLookup: (patch: Partial<PoolLookup>) =>
      setLookup((value) => (value ? { ...value, ...patch } : null)),
    changeRow,
    isTaken,
    lookup,
    lookupRows: lookup ? lookupRows(lookup) : [],
    notice,
    removeRows,
    shownCandidates,
    startLookup: (row: UpstreamDraft) => void startLookup(row),
  };
}

export type PoolEditor = ReturnType<typeof usePool>;
