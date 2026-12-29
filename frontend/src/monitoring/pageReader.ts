import { errorText } from "../errorText";

export type ReadRequest = {
  /** Path of the request, which also says range and detail. */
  path: string;
  /** What may stand in while this request runs: the same thing, asked before. */
  subject: string;
};

export type ReadEntry<T> = {
  error: string | null;
  /** When the shown data arrived, in milliseconds. */
  loadedAt: number | null;
  /** Shown data belongs to an earlier choice; the right one is on its way. */
  stale: boolean;
  view: T | null;
};

/** Enough to step back and forth between a few ranges and metrics. */
const KEPT_ANSWERS = 48;

export const NOTHING_READ: ReadEntry<never> = {
  error: null,
  loadedAt: null,
  stale: false,
  view: null,
};

type Answer<T> = { loadedAt: number; view: T };

/**
 * Reads what a page shows. It keeps answers by request, so a late one can
 * never replace what is asked for now, and only a few run at a time.
 */
export class PageReader<T> {
  private readonly answers = new Map<string, Answer<T>>();
  private readonly errors = new Map<string, string>();
  private readonly newestOfSubject = new Map<string, string>();
  private readonly running = new Set<string>();
  private queue: ReadRequest[] = [];
  private wanted: ReadRequest[] = [];
  private closed = false;

  constructor(
    private readonly read: (path: string) => Promise<T>,
    private readonly changed: () => void,
    private readonly parallel: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Sets what the page shows from here on. Loads what is missing or older
   * than `maxAgeMs`, and forgets waiting requests nobody needs any more.
   */
  show(requests: readonly ReadRequest[], maxAgeMs: number): void {
    this.closed = false;
    this.wanted = [...requests];
    const paths = new Set(requests.map((request) => request.path));
    this.queue = this.queue.filter((request) => paths.has(request.path));
    for (const request of requests) {
      const answer = this.answers.get(request.path);
      if (answer && this.now() - answer.loadedAt < maxAgeMs) {
        this.newestOfSubject.set(request.subject, request.path);
      } else {
        this.enqueue(request);
      }
    }
    this.changed();
    this.pump();
  }

  /** Reads everything that is shown again. The current data stays meanwhile. */
  refresh(): void {
    for (const request of this.wanted) this.enqueue(request);
    this.changed();
    this.pump();
  }

  entry(request: ReadRequest): ReadEntry<T> {
    const error = this.errors.get(request.path) ?? null;
    const own = this.answers.get(request.path);
    // Once the request failed, nothing replaces the earlier choice any more,
    // and it would pass for the one that was asked for.
    const stand =
      own || error
        ? undefined
        : this.answers.get(this.newestOfSubject.get(request.subject) ?? "");
    const shown = own ?? stand;
    return {
      error,
      loadedAt: shown?.loadedAt ?? null,
      stale: !own && Boolean(stand),
      view: shown?.view ?? null,
    };
  }

  /** Whether anything shown is being read. */
  get busy(): boolean {
    return this.wanted.some(
      (request) =>
        this.running.has(request.path) ||
        this.queue.some((waiting) => waiting.path === request.path),
    );
  }

  close(): void {
    this.closed = true;
    this.queue = [];
    this.wanted = [];
  }

  private enqueue(request: ReadRequest): void {
    if (
      this.running.has(request.path) ||
      this.queue.some((waiting) => waiting.path === request.path)
    ) {
      return;
    }
    this.queue.push(request);
  }

  private pump(): void {
    while (!this.closed && this.running.size < this.parallel) {
      const request = this.queue.shift();
      if (!request) return;
      this.running.add(request.path);
      void this.load(request);
    }
  }

  private async load(request: ReadRequest): Promise<void> {
    try {
      const view = await this.read(request.path);
      this.answers.delete(request.path);
      this.answers.set(request.path, { loadedAt: this.now(), view });
      this.errors.delete(request.path);
      if (this.wanted.some((shown) => shown.path === request.path)) {
        this.newestOfSubject.set(request.subject, request.path);
      }
      this.forgetOldest();
    } catch (error) {
      this.errors.set(request.path, errorText(error));
    } finally {
      this.running.delete(request.path);
      if (!this.closed) {
        this.changed();
        this.pump();
      }
    }
  }

  private forgetOldest(): void {
    const shown = new Set([
      ...this.wanted.map((request) => request.path),
      ...this.newestOfSubject.values(),
    ]);
    for (const path of this.answers.keys()) {
      if (this.answers.size <= KEPT_ANSWERS) return;
      if (!shown.has(path)) this.answers.delete(path);
    }
  }
}
