import type { FileBrowserEntry, FileListStatus } from "../../../fileBrowser";
import { counted } from "../text";
import { parentPath } from "./paths";

/**
 * The agent answers a listing with one status message limited to 32 KiB.
 * Folders are read in pages that stay well below that. An entry takes 200 to
 * 330 bytes, which makes 75 entries at most about 25 KiB.
 */
export const LISTING_PAGE = 75;
/** A smaller first page for folders with long names. */
export const CAREFUL_LISTING_PAGE = 20;
const PAGE_TARGET_BYTES = 24 * 1024;
/** Loaded without being asked. Anything beyond comes with "Load more". */
export const LISTING_STEP = 300;

export type FolderListing = {
  /** Folders first, then by name, as the agent sorts them. */
  entries: FileBrowserEntry[];
  folder: FileBrowserEntry;
  /** The agent stopped reading here because the folder is enormous. */
  scanLimit: number | null;
  /** How many entries can be loaded; below the real number at a scan limit. */
  total: number;
  /** Position after the last page, counted as the agent counts. */
  nextOffset: number;
};

export type ListingPage = { limit: number; offset: number };

export function startListing(page: FileListStatus): FolderListing {
  return {
    entries: sortEntries(page.entries),
    folder: page.metadata,
    nextOffset: page.offset + page.entries.length,
    scanLimit: page.truncated_by_scan_cap
      ? (page.scan_cap_entries ?? page.scanned_entries ?? null)
      : null,
    total: Math.max(
      page.total_entries ?? page.visible_entries_scanned ?? 0,
      page.offset + page.entries.length,
    ),
  };
}

/** Adds a page. Pages may arrive in any order and may overlap. */
export function addPage(
  listing: FolderListing,
  page: FileListStatus,
): FolderListing {
  const next = startListing(page);
  const byPath = new Map(listing.entries.map((entry) => [entry.path, entry]));
  for (const entry of page.entries) byPath.set(entry.path, entry);
  return {
    ...next,
    entries: sortEntries([...byPath.values()]),
    nextOffset: Math.max(listing.nextOffset, next.nextOffset),
    // An empty page means that the folder has shrunk since the first one.
    total: page.entries.length === 0 ? listing.entries.length : next.total,
  };
}

export function hasMoreEntries(listing: FolderListing): boolean {
  return (
    listing.nextOffset < listing.total &&
    listing.entries.length < listing.total
  );
}

/** Estimate page sizes from the entries already seen. A later page may still need splitting. */
export function followingPages(
  listing: FolderListing,
  step = LISTING_STEP,
): ListingPage[] {
  const limit = pageSizeFor(listing.entries);
  const end = Math.min(
    listing.total,
    // The first step tops the first page up instead of adding to it.
    listing.nextOffset < step ? step : listing.nextOffset + step,
  );
  const pages: ListingPage[] = [];
  for (let offset = listing.nextOffset; offset < end; offset += limit) {
    pages.push({ limit: Math.min(limit, end - offset), offset });
  }
  return pages;
}

function pageSizeFor(entries: readonly FileBrowserEntry[]): number {
  if (entries.length === 0) return LISTING_PAGE;
  const encoder = new TextEncoder();
  const bytes = entries.reduce(
    (sum, entry) => sum + encoder.encode(JSON.stringify(entry)).length + 1,
    0,
  );
  const fitting = Math.floor(PAGE_TARGET_BYTES / (bytes / entries.length));
  return Math.max(1, Math.min(LISTING_PAGE, fitting));
}

/** The agent's own order: folders first, then case-insensitive by name. */
function sortEntries(
  entries: readonly FileBrowserEntry[],
): FileBrowserEntry[] {
  return [...entries].sort(
    (left, right) =>
      Number(right.is_dir) - Number(left.is_dir) ||
      left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
      left.name.localeCompare(right.name),
  );
}

/** Puts one created or changed entry into a listing that is already open. */
export function withEntry(
  listing: FolderListing,
  entry: FileBrowserEntry,
): FolderListing {
  if (parentPath(entry.path) !== listing.folder.path) return listing;
  const known = listing.entries.some((item) => item.path === entry.path);
  return {
    ...listing,
    entries: sortEntries([
      ...listing.entries.filter((item) => item.path !== entry.path),
      entry,
    ]),
    // The offset stays: reading one entry twice is harmless, skipping is not.
    total: listing.total + (known ? 0 : 1),
  };
}

export function withoutEntry(
  listing: FolderListing,
  path: string,
): FolderListing {
  const entries = listing.entries.filter((entry) => entry.path !== path);
  const removed = listing.entries.length - entries.length;
  return removed === 0
    ? listing
    : {
        ...listing,
        entries,
        nextOffset: listing.nextOffset - removed,
        total: listing.total - removed,
      };
}

/** "Showing 300 of 2,431", or null while everything is on screen. */
export function listingNote(listing: FolderListing): string | null {
  const shown = listing.entries.length.toLocaleString("en-US");
  if (listing.scanLimit !== null) {
    const scanned = listing.scanLimit.toLocaleString("en-US");
    return `More than ${scanned} entries, showing ${shown} of them`;
  }
  return hasMoreEntries(listing)
    ? `Showing ${shown} of ${listing.total.toLocaleString("en-US")}`
    : null;
}

/** "5 folders, 12 files, 3.4 MB", or null while only a part is on screen. */
export function listingSummary(
  listing: FolderListing,
  formatBytes: (bytes: number) => string,
): string | null {
  const { entries } = listing;
  if (entries.length === 0 || listingNote(listing) !== null) return null;
  const files = entries.filter((entry) => !entry.is_dir);
  const folders = entries.length - files.length;
  return [
    folders > 0 && counted(folders, "folder"),
    files.length > 0 && counted(files.length, "file"),
    files.some((file) => file.is_file) &&
      formatBytes(
        files.reduce((sum, file) => sum + (file.is_file ? file.size_bytes : 0), 0),
      ),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Where a link leads, worked out from its text. The agent refuses to save
 * through a link, so links are opened at the place they point to.
 */
export function linkDestination(link: FileBrowserEntry): string | null {
  const target = link.symlink_target?.trim();
  if (!target) return null;
  const parts = target.startsWith("/")
    ? []
    : parentPath(link.path).split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}
