import { createContext, useContext } from "react";

/**
 * A chart inside a card puts its menu and its reading into the card's header,
 * so a small chart does not need a toolbar row of its own.
 */
export type ChartSlotElements = {
  menu: HTMLElement | null;
  reading: HTMLElement | null;
};

const ChartSlotsContext = createContext<ChartSlotElements | null>(null);

export const ChartSlotsProvider = ChartSlotsContext.Provider;

export function useChartSlots(): ChartSlotElements | null {
  return useContext(ChartSlotsContext);
}
