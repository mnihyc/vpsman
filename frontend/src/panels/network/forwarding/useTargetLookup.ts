import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import type { ResolveHostnameResponse } from "../../../types";
import type { ForwardDraft } from "./forwardDraft";

type LookupState = {
  busy: boolean;
  /** Addresses to choose from. Null until a name has been looked up. */
  candidates: ResolveHostnameResponse["candidates"] | null;
  error: string | null;
};

const IDLE: LookupState = { busy: false, candidates: null, error: null };

/**
 * Looks up the name of a single target. The address has to be chosen by hand,
 * and a late answer never touches a draft that has moved on.
 */
export function useTargetLookup(
  draft: ForwardDraft,
  apply: (patch: Partial<ForwardDraft>) => void,
) {
  const { resolvePortForwardHostname } = useConsole().dashboard;
  const [state, setState] = useState<LookupState>(IDLE);
  const generation = useRef(0);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  const cancel = useCallback(() => {
    generation.current += 1;
    setState(IDLE);
  }, []);

  const start = useCallback(async () => {
    const { mode } = latest.current;
    const name = latest.current.targetInput.trim();
    generation.current += 1;
    const ticket = generation.current;
    const isCurrent = () =>
      generation.current === ticket &&
      latest.current.mode === mode &&
      latest.current.targetInput.trim() === name;
    setState({ ...IDLE, busy: true });
    try {
      const answer = await resolvePortForwardHostname(name, mode);
      if (!isCurrent()) return;
      apply({
        targetHostname: answer.hostname,
        targetInput: answer.hostname,
        targetIp: "",
      });
      setState({ ...IDLE, candidates: answer.candidates });
    } catch (error) {
      if (isCurrent()) setState({ ...IDLE, error: errorText(error) });
    }
  }, [apply, resolvePortForwardHostname]);

  return { ...state, cancel, start: () => void start() };
}
