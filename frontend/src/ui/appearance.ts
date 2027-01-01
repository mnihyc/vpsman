import { useSyncExternalStore } from "react";

/**
 * Per-browser appearance: theme, density, accent, sidebar width, open areas,
 * pinned pages and start page. It is applied as data attributes on <html>,
 * which is all the CSS needs. public/theme.js applies the same values before
 * the app loads, so a dark console never flashes white.
 */

export type ThemeChoice = "dark" | "light" | "system";
export type Density = "comfortable" | "compact";
export type Accent = "cobalt" | "graphite" | "teal" | "violet";

export type Appearance = {
  accent: Accent;
  density: Density;
  /** Page ids shown first in the sidebar, in the operator's own order. */
  pinned: string[];
  sidebar: "full" | "rail";
  /** Page id opened when the console is loaded without a route. */
  startPage: string;
  theme: ThemeChoice;
  /** Areas of the sidebar somebody opened (true) or folded (false). */
  unfolded: Record<string, boolean>;
};

const APPEARANCE_STORAGE_KEY = "vpsman.appearance";

const DEFAULT_APPEARANCE: Appearance = {
  accent: "cobalt",
  density: "comfortable",
  pinned: [],
  sidebar: "full",
  startPage: "home",
  theme: "system",
  unfolded: {},
};

const THEMES: readonly ThemeChoice[] = ["system", "light", "dark"];
const DENSITIES: readonly Density[] = ["comfortable", "compact"];
const ACCENTS: readonly Accent[] = ["cobalt", "teal", "violet", "graphite"];

const listeners = new Set<() => void>();
let current = readAppearance();

export function getAppearance(): Appearance {
  return current;
}

export function setAppearance(patch: Partial<Appearance>): void {
  current = sanitize({ ...current, ...patch });
  try {
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify(current),
    );
  } catch {
    // Appearance is a convenience; a blocked store must not break the console.
  }
  applyAppearance();
  notify();
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, getAppearance, getAppearance);
}

/** The theme actually shown, after resolving "system". */
function resolvedTheme(): "dark" | "light" {
  if (current.theme !== "system") return current.theme;
  return darkQuery()?.matches ? "dark" : "light";
}

export function useResolvedTheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, resolvedTheme, () => "light");
}

export function applyAppearance(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  root.dataset.density = current.density;
  root.dataset.accent = current.accent;
}

/** Reads a token as the browser resolves it now, for canvas and xterm. */
export function tokenColor(name: string): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", handleStorage);
    darkQuery()?.addEventListener("change", handleSystemTheme);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("storage", handleStorage);
      darkQuery()?.removeEventListener("change", handleSystemTheme);
    }
  };
}

function handleStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== APPEARANCE_STORAGE_KEY) return;
  current = readAppearance();
  applyAppearance();
  notify();
}

function handleSystemTheme() {
  if (current.theme !== "system") return;
  applyAppearance();
  notify();
}

function notify() {
  for (const listener of listeners) listener();
}

function darkQuery(): MediaQueryList | null {
  return typeof window === "undefined"
    ? null
    : window.matchMedia("(prefers-color-scheme: dark)");
}

function readAppearance(): Appearance {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return sanitize(raw ? (JSON.parse(raw) as Partial<Appearance>) : {});
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

function sanitize(value: Partial<Appearance> | null): Appearance {
  const source = value && typeof value === "object" ? value : {};
  const oneOf = <T extends string>(
    options: readonly T[],
    candidate: unknown,
    fallback: T,
  ) => options.find((option) => option === candidate) ?? fallback;
  return {
    accent: oneOf(ACCENTS, source.accent, DEFAULT_APPEARANCE.accent),
    density: oneOf(DENSITIES, source.density, DEFAULT_APPEARANCE.density),
    pinned: Array.isArray(source.pinned)
      ? [...new Set(source.pinned.filter((id) => typeof id === "string"))]
      : DEFAULT_APPEARANCE.pinned,
    sidebar: source.sidebar === "rail" ? "rail" : "full",
    startPage:
      typeof source.startPage === "string" && source.startPage
        ? source.startPage
        : DEFAULT_APPEARANCE.startPage,
    theme: oneOf(THEMES, source.theme, DEFAULT_APPEARANCE.theme),
    unfolded:
      source.unfolded && typeof source.unfolded === "object"
        ? Object.fromEntries(
            Object.entries(source.unfolded).filter(
              ([, open]) => typeof open === "boolean",
            ),
          )
        : DEFAULT_APPEARANCE.unfolded,
  };
}
