import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActivityQuery } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type { AuditLogRecord } from "../../types";
import { timestampMillis } from "../../utils";

/** Rows asked for at once when searching or going further back. */
const PAGE = 500;

/** Stands for the plain log, without a question. */
const PLAIN = JSON.stringify({} satisfies ActivityQuery);

type Source = {
  /** How many rows the control plane has already given for this search. */
  offset: number;
  /** Nothing older is left. */
  complete: boolean;
  rows: AuditLogRecord[];
};

/**
 * The newest entries come from the data every page shares and stay live.
 * Searches and older entries are read here on request, and belong to this
 * page only. New entries shift the pages of the control plane, so rows are
 * matched by their id.
 */
export function useActivityLog(searches: readonly ActivityQuery[]) {
  const { dashboard } = useConsole();
  const { audits, auditsTruncated, queryAuditLogs } = dashboard;
  /** What was read for each question, by its text. */
  const [sources, setSources] = useState<Record<string, Source>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runRef = useRef(0);
  const key = searches.map((search) => JSON.stringify(search)).join("\n");
  const wanted = useMemo(() => (key ? key.split("\n") : [PLAIN]), [key]);

  const sourceOf = useCallback(
    (search: string): Source =>
      sources[search] ??
      (search === PLAIN
        ? { complete: !auditsTruncated, offset: audits.length, rows: [] }
        : { complete: false, offset: 0, rows: [] }),
    [audits.length, auditsTruncated, sources],
  );

  const read = useCallback(
    async (requests: Array<{ search: string; source: Source }>) => {
      if (requests.length === 0) return;
      const run = (runRef.current += 1);
      setLoading(true);
      setError(null);
      const results = await Promise.allSettled(
        requests.map(({ search, source }) =>
          queryAuditLogs({
            ...(JSON.parse(search) as ActivityQuery),
            limit: PAGE,
            offset: source.offset,
          }),
        ),
      );
      // Whatever arrived is a true part of the log, also after the question
      // has changed; only the state of the current question is reported.
      setSources((current) => {
        const next = { ...current };
        results.forEach((result, index) => {
          if (result.status !== "fulfilled") return;
          const { search, source } = requests[index];
          next[search] = {
            complete: result.value.length < PAGE,
            offset: source.offset + result.value.length,
            rows: uniqueRows([...source.rows, ...result.value]),
          };
        });
        return next;
      });
      if (runRef.current !== run) return;
      const failed = results.find((result) => result.status === "rejected");
      setError(failed ? errorText(failed.reason) : null);
      setLoading(false);
    },
    [queryAuditLogs],
  );

  // Asks each search once; "Load older" continues from there.
  useEffect(() => {
    void read(
      wanted
        .filter((search) => search !== PLAIN && !sources[search])
        .map((search) => ({ search, source: sourceOf(search) })),
    );
    // A new question starts this, not the answer to the last one.
  }, [wanted, read]);

  const rows = useMemo(
    () =>
      uniqueRows([
        ...audits,
        ...[PLAIN, ...wanted].flatMap((search) => sources[search]?.rows ?? []),
      ]),
    [audits, sources, wanted],
  );
  const pending = wanted
    .map((search) => ({ search, source: sourceOf(search) }))
    .filter(({ source }) => !source.complete);

  return {
    /** Nothing after this time is missing. Null: the log is complete. */
    completeSince: latest(
      pending.map(({ search, source }) =>
        oldest(search === PLAIN ? [...audits, ...source.rows] : source.rows),
      ),
    ),
    error,
    loading,
    /** Null when the whole log has been read. */
    loadOlder: pending.length > 0 ? () => void read(pending) : null,
    rows,
  };
}

function uniqueRows(rows: AuditLogRecord[]): AuditLogRecord[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function oldest(rows: readonly AuditLogRecord[]): string | null {
  return pick(
    rows.map((row) => row.created_at),
    (left, right) => left < right,
  );
}

function latest(times: ReadonlyArray<string | null>): string | null {
  return pick(
    times.filter((time) => time !== null),
    (left, right) => left > right,
  );
}

function pick(
  times: readonly string[],
  wins: (left: number, right: number) => boolean,
): string | null {
  return times.reduce<string | null>(
    (best, time) =>
      best === null || wins(timestampMillis(time), timestampMillis(best))
        ? time
        : best,
    null,
  );
}
