import { useCallback, useMemo } from "react";
import {
  buildParseableSearchValueSuggestions,
  searchFieldsForSearchValues,
} from "../../components/searchSuggestions";
import { filterBySearchExpression } from "../../searchExpression";
import { useTunnelColumns } from "./tunnelColumns";
import type { TunnelRow } from "./useTunnelRows";

/**
 * Finds tunnels the way the search of their list does, so that the same words
 * find the same tunnels on the map.
 */
export function useTunnelSearch(rows: TunnelRow[], search: string) {
  const columns = useTunnelColumns();
  const values = useCallback(
    (row: TunnelRow) => columns.map((column) => column.searchValue?.(row)),
    [columns],
  );
  const fields = useCallback(
    (row: TunnelRow) => searchFieldsForSearchValues(values(row)),
    [values],
  );
  const found = useMemo(
    () => filterBySearchExpression(rows, search, fields),
    [fields, rows, search],
  );
  return {
    /** What is wrong with the search, as the parser names it. */
    error: found.error,
    items: found.items,
    suggestions: useCallback(
      () => buildParseableSearchValueSuggestions(rows, values, fields),
      [fields, rows, values],
    ),
  };
}
