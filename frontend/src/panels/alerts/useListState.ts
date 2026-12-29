import { useHistoryEntryState } from "../../historyEntryState";

/**
 * A filter of a list. Back brings it back, and it stays while one of the rows
 * opens in a sheet over the list.
 */
export function useListState<T>(slot: string, first: T) {
  return useHistoryEntryState<T>(slot, (shown?: T) => shown ?? first);
}
