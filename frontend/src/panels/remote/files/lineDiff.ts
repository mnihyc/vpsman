/**
 * Compares two texts line by line for the review before saving. Shows whole
 * changed lines with a little context, like a unified diff.
 */

export type DiffLine = {
  /** Line number before the change, null for an added line. */
  before: number | null;
  /** Line number after the change, null for a removed line. */
  after: number | null;
  kind: "added" | "removed" | "same";
  text: string;
};

export type LineDiff = {
  added: number;
  /** The line break at the very end, which no changed line would show. */
  finalLineBreak: "added" | "removed" | null;
  /** Runs of changes with their context. The gaps between them are equal. */
  hunks: DiffLine[][];
  removed: number;
};

const CONTEXT_LINES = 3;
/**
 * Work limit for finding the shortest edit. Beyond it the changed middle part
 * is shown as removed and added as a whole, which is always correct.
 */
const MAX_EDIT_DISTANCE = 1_000;

export function diffLines(before: string, after: string): LineDiff {
  const left = splitLines(before);
  const right = splitLines(after);
  let start = 0;
  while (
    start < left.length &&
    start < right.length &&
    left[start] === right[start]
  ) {
    start += 1;
  }
  let end = 0;
  while (
    end < left.length - start &&
    end < right.length - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  ) {
    end += 1;
  }
  const lines: DiffLine[] = [];
  const same = (from: number, to: number) => {
    for (let index = from; index < to; index += 1) {
      lines.push({
        after: right.length - left.length + index + 1,
        before: index + 1,
        kind: "same",
        text: left[index],
      });
    }
  };
  for (let index = 0; index < start; index += 1) {
    lines.push({
      after: index + 1,
      before: index + 1,
      kind: "same",
      text: left[index],
    });
  }
  lines.push(
    ...editScript(
      left.slice(start, left.length - end),
      right.slice(start, right.length - end),
      start,
    ),
  );
  same(left.length - end, left.length);
  const endsBefore = before.endsWith("\n");
  const endsAfter = after.endsWith("\n");
  return {
    added: lines.filter((line) => line.kind === "added").length,
    finalLineBreak:
      !before || !after || endsBefore === endsAfter
        ? null
        : endsAfter
          ? "added"
          : "removed",
    hunks: hunksOf(lines),
    removed: lines.filter((line) => line.kind === "removed").length,
  };
}

/** A trailing line break ends the last line, it does not start another one. */
function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Myers' shortest edit script for the part that differs. */
function editScript(
  left: string[],
  right: string[],
  offset: number,
): DiffLine[] {
  const removed = (index: number): DiffLine => ({
    after: null,
    before: offset + index + 1,
    kind: "removed",
    text: left[index],
  });
  const added = (index: number): DiffLine => ({
    after: offset + index + 1,
    before: null,
    kind: "added",
    text: right[index],
  });
  const replaceAll = () => [
    ...left.map((_, index) => removed(index)),
    ...right.map((_, index) => added(index)),
  ];
  if (left.length === 0 || right.length === 0) return replaceAll();

  const limit = Math.min(left.length + right.length, MAX_EDIT_DISTANCE);
  const furthest = new Map<number, number>([[1, 0]]);
  const trace: Array<Map<number, number>> = [];
  let found = -1;
  for (let distance = 0; distance <= limit && found < 0; distance += 1) {
    trace.push(new Map(furthest));
    for (let k = -distance; k <= distance; k += 2) {
      let x =
        k === -distance ||
        (k !== distance && reach(furthest, k - 1) < reach(furthest, k + 1))
          ? reach(furthest, k + 1)
          : reach(furthest, k - 1) + 1;
      let y = x - k;
      while (x < left.length && y < right.length && left[x] === right[y]) {
        x += 1;
        y += 1;
      }
      furthest.set(k, x);
      if (x >= left.length && y >= right.length) {
        found = distance;
        break;
      }
    }
  }
  if (found < 0) return replaceAll();

  const script: DiffLine[] = [];
  let x = left.length;
  let y = right.length;
  for (let distance = found; distance >= 0; distance -= 1) {
    const known = trace[distance];
    const k = x - y;
    const previousK =
      k === -distance ||
      (k !== distance && reach(known, k - 1) < reach(known, k + 1))
        ? k + 1
        : k - 1;
    const previousX = distance === 0 ? 0 : reach(known, previousK);
    const previousY = distance === 0 ? 0 : previousX - previousK;
    while (x > previousX && y > previousY) {
      x -= 1;
      y -= 1;
      script.push({
        after: offset + y + 1,
        before: offset + x + 1,
        kind: "same",
        text: left[x],
      });
    }
    if (distance === 0) break;
    if (x === previousX) {
      y -= 1;
      script.push(added(y));
    } else {
      x -= 1;
      script.push(removed(x));
    }
  }
  return removedBeforeAdded(script.reverse());
}

function reach(furthest: Map<number, number>, k: number): number {
  return furthest.get(k) ?? -1;
}

/** Within one run of changes, what goes away reads better before what comes. */
function removedBeforeAdded(script: DiffLine[]): DiffLine[] {
  const ordered: DiffLine[] = [];
  let run: DiffLine[] = [];
  const flush = () => {
    ordered.push(
      ...run.filter((line) => line.kind === "removed"),
      ...run.filter((line) => line.kind === "added"),
    );
    run = [];
  };
  for (const line of script) {
    if (line.kind === "same") {
      flush();
      ordered.push(line);
    } else {
      run.push(line);
    }
  }
  flush();
  return ordered;
}

function hunksOf(lines: DiffLine[]): DiffLine[][] {
  const hunks: DiffLine[][] = [];
  let from = -1;
  let to = -1;
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    const start = Math.max(0, index - CONTEXT_LINES);
    if (from >= 0 && start > to) {
      hunks.push(lines.slice(from, to));
      from = start;
    } else if (from < 0) {
      from = start;
    }
    to = Math.min(lines.length, index + CONTEXT_LINES + 1);
  });
  if (from >= 0) hunks.push(lines.slice(from, to));
  return hunks;
}
