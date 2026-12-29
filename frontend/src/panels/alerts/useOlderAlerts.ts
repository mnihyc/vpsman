import { useCallback, useEffect, useState } from "react";
import type {
  ConsoleDataGridColumn,
  ConsoleDataGridSearchState,
} from "../../components/ConsoleDataGrid";
import { searchFieldsForSearchValues } from "../../components/searchSuggestions";
import { useConsole } from "../../console/ConsoleContext";
import { filterBySearchExpression } from "../../searchExpression";
import type { FleetAlertRecord } from "../../types";

const NO_SEARCH: ConsoleDataGridSearchState = {
  error: null,
  matchingCount: 0,
  pageSize: 0,
  query: "",
};

/**
 * There can be more one-time alerts than are loaded. While a search does not
 * fill the page, older ones are fetched and searched too, until it does or
 * until the end is reached.
 */
export function useOlderAlertSearch(
  columns: ConsoleDataGridColumn<FleetAlertRecord>[],
) {
  const { dashboard } = useConsole();
  const {
    fleetAlertEventReviewError: feedError,
    fleetAlertEventReviewHasMore: listHasMore,
    fleetAlertEventReviewLoading: feedLoading,
    fleetAlertEventReviewVerified: feedVerified,
    fleetAlertEventSearchHasMore: searchHasMore,
    fleetAlertEventSearchQuery: searchedQuery,
    fleetAlertEventSearchScannedCount: scanned,
    searchOlderFleetAlertEvents,
  } = dashboard;
  const [state, setState] = useState(NO_SEARCH);
  const onSearchStateChange = useCallback(
    (next: ConsoleDataGridSearchState) => {
      setState((current) =>
        current.error === next.error &&
        current.matchingCount === next.matchingCount &&
        current.pageSize === next.pageSize &&
        current.query === next.query
          ? current
          : next,
      );
    },
    [],
  );

  const query = state.query.trim();
  const needsMore =
    listHasMore &&
    query.length > 0 &&
    state.error === null &&
    state.matchingCount < state.pageSize;
  const sequenceIsCurrent = searchedQuery === query;
  const searching = needsMore && (!sequenceIsCurrent || searchHasMore);
  const matching = useCallback(
    (items: FleetAlertRecord[]) => {
      const result = filterBySearchExpression(items, query, (alert) =>
        searchFieldsForSearchValues(
          // As in the list: every column with words in it names them itself.
          columns.map((column) => column.searchValue?.(alert)),
        ),
      );
      return result.error ? [] : result.items;
    },
    [columns, query],
  );

  useEffect(() => {
    if (
      !feedVerified ||
      feedLoading ||
      feedError ||
      (sequenceIsCurrent && !searching)
    ) {
      return;
    }
    void searchOlderFleetAlertEvents(query, matching, needsMore);
  }, [
    feedError,
    feedLoading,
    feedVerified,
    matching,
    needsMore,
    query,
    searchOlderFleetAlertEvents,
    searching,
    sequenceIsCurrent,
  ]);

  return { onSearchStateChange, query, scanned, searching };
}
