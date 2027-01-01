import { useCallback, useEffect, useState } from "react";
import type { Point } from "./mapLayout";

/**
 * Where somebody put the servers, as shares of the width and height of the
 * map: the same arrangement fits a larger window and a map with a filter.
 */
export type MapPlaces = Readonly<Record<string, Point>>;

const STORAGE_KEY = "vpsman.network.mapPlaces";
const NOWHERE: MapPlaces = {};

/** The arrangement of the map in this browser. */
export function useMapPlaces() {
  const [places, setPlaces] = useState(readPlaces);
  useEffect(() => writePlaces(places), [places]);
  return {
    arranged: Object.keys(places).length > 0,
    move: useCallback(
      (id: string, place: Point) =>
        setPlaces((known) => ({ ...known, [id]: place })),
      [],
    ),
    places,
    /** Gives back what was there, so that it can be undone. */
    reset: () => {
      setPlaces(NOWHERE);
      return () => setPlaces(places);
    },
  };
}

function readPlaces(): MapPlaces {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    if (!stored || typeof stored !== "object") return NOWHERE;
    return Object.fromEntries(
      Object.entries(stored).filter(
        ([, place]) => isShare(place?.x) && isShare(place?.y),
      ),
    ) as MapPlaces;
  } catch {
    return NOWHERE;
  }
}

function isShare(value: unknown): boolean {
  return typeof value === "number" && value >= 0 && value <= 1;
}

function writePlaces(places: MapPlaces) {
  try {
    if (Object.keys(places).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(places));
    }
  } catch {
    // Without storage the arrangement lasts until the page is left.
  }
}
