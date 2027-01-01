import { useCallback, useSyncExternalStore } from "react";
import { forgetWithAccount } from "../../accountMemory";
import type { JobTargetRecord, TunnelEndpointSide } from "../../types";
import type { TestResult } from "./testResults";
import {
  readTestOptions,
  type EndChoice,
  type SpeedChoice,
  type TestKind,
  type TestOptions,
} from "./tunnelTest";

/**
 * A test goes on while somebody looks at another tunnel or page, so what is
 * known about it is kept here and not by the page that started it. The same
 * for what was chosen for the next test.
 */

export type TestRunJob = {
  finished: boolean;
  from: TunnelEndpointSide;
  jobId: string;
  sentAt: number;
  targets: JobTargetRecord[];
};

/** Why a test, or its second half, did not get going. */
export type TestProblem = {
  /** Nobody said no, so it may run all the same. */
  mayRun: boolean;
  text: string;
};

/** A test that was started here, from the first job to the last result. */
export type TestRun = {
  /** Why the rest could not start. What was measured before stays. */
  error: TestProblem | null;
  finished: boolean;
  jobs: TestRunJob[];
  kind: TestKind;
  results: TestResult[];
  /** How many jobs this test has in total. */
  total: number;
};

type TestState = {
  ends: EndChoice;
  run: TestRun | null;
  speed: SpeedChoice;
};

const UNTOUCHED: TestState = { ends: "both", run: null, speed: "both" };

const states = new Map<string, TestState>();
const listeners = new Set<() => void>();
let typed: TestOptions | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tell() {
  for (const listener of listeners) listener();
}

export function rememberTest(planId: string, change: Partial<TestState>) {
  states.set(planId, { ...(states.get(planId) ?? UNTOUCHED), ...change });
  tell();
}

export function useTestMemory(planId: string): TestState {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => states.get(planId) ?? UNTOUCHED, [planId]),
  );
}

/** The options as typed last, the same for every tunnel. */
export function useTestOptions(): [
  TestOptions,
  (options: TestOptions) => void,
] {
  const options = useSyncExternalStore(
    subscribe,
    () => (typed ??= readTestOptions()),
  );
  const change = useCallback((next: TestOptions) => {
    typed = next;
    tell();
  }, []);
  return [options, change];
}

/* Who follows a test ---------------------------------------------------------- */

/** Counts up with every run, so one that was given up stops by itself. */
const runNumbers = new Map<string, number>();
const watchers = new Map<string, number>();

forgetWithAccount(() => {
  for (const planId of states.keys()) nextRun(planId);
  states.clear();
  typed = null;
  tell();
});

export function nextRun(planId: string): number {
  const number = (runNumbers.get(planId) ?? 0) + 1;
  runNumbers.set(planId, number);
  return number;
}

export function isLatestRun(planId: string, number: number): boolean {
  return runNumbers.get(planId) === number;
}

/** Call while the test of a tunnel is on screen. */
export function watchTest(planId: string): () => void {
  watchers.set(planId, (watchers.get(planId) ?? 0) + 1);
  return () => {
    watchers.set(planId, (watchers.get(planId) ?? 1) - 1);
  };
}

export function isWatched(planId: string): boolean {
  return (watchers.get(planId) ?? 0) > 0;
}
