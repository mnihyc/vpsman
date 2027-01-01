import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { FLEET_DETAIL_LIMIT, SEARCH_TYPING_DELAY_MS } from "../constants";
import { errorText } from "../errorText";
import { operationTitle } from "../operationText";
import type { CommandTemplateRecord } from "../types";

type Page = {
  commands: CommandTemplateRecord[];
  offset: number;
  more: boolean;
};

const EMPTY: Page = { commands: [], offset: 0, more: false };

/** A small library is already loaded. Larger ones are searched on the server
 * with the same page size as the initial view. Open only as much as needed.
 * `kept` holds the search of a list that somebody comes back to. */
export function useCommandLibrary(
  open: boolean,
  kept?: readonly [query: string, setQuery: (query: string) => void],
) {
  const {
    dashboard: {
      apiToken,
      commandTemplates: recent,
      commandTemplatesTruncated: truncated,
    },
  } = useConsole();
  const own = useState("");
  const [query, setQuery] = kept ?? own;
  const q = query.trim();
  const [result, setResult] = useState<{
    page: Page;
    query: string;
    seed: CommandTemplateRecord[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const remote = open && truncated;
  const read = useCallback(
    async (before: Page) => {
      if (!apiToken) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setPending(true);
      setError(null);
      try {
        const rows = await apiPost<CommandTemplateRecord[]>(
          "/api/v1/command-templates/search",
          apiToken,
          { q, offset: before.offset, limit: FLEET_DETAIL_LIMIT },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const commands = new Map(
          [...before.commands, ...rows].map((item) => [item.id, item]),
        );
        setResult({
          seed: recent,
          query: q,
          page: {
            commands: [...commands.values()],
            offset: before.offset + rows.length,
            more: rows.length === FLEET_DETAIL_LIMIT,
          },
        });
      } catch (failure) {
        if (!controller.signal.aborted) setError(errorText(failure));
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    },
    [apiToken, q, recent],
  );
  useEffect(() => {
    setResult(null);
    setError(null);
    setPending(remote && !!q);
    const timer =
      remote && q
        ? window.setTimeout(() => void read(EMPTY), SEARCH_TYPING_DELAY_MS)
        : undefined;
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
    };
  }, [read, remote, q]);

  const current =
    result?.seed === recent && result.query === q ? result.page : null;
  const page =
    current ??
    (remote && q
      ? EMPTY
      : { commands: recent, offset: recent.length, more: truncated });
  const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const commands =
    remote || !q
      ? page.commands
      : recent.filter((command) => {
          const text = [
            command.id,
            command.name,
            command.scope_kind,
            command.scope_value,
            command.command_type,
            command.display_group,
            operationTitle(command.operation),
            command.operation.type === "shell_script"
              ? command.operation.script
              : null,
          ]
            .join(" ")
            .toLocaleLowerCase();
          return words.every((word) => text.includes(word));
        });
  return {
    commands,
    query,
    setQuery,
    error,
    pending: pending || (remote && !!q && !current && !error),
    more: page.more,
    loadMore: () => void read(page),
  };
}
