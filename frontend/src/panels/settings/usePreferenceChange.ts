import { useRef, useState } from "react";
import { errorText } from "../../errorText";
import { usePanelDisplaySettings } from "../../panelDisplay";
import type { OperatorPreferences } from "../../types";

export type PreferencePatch = Partial<OperatorPreferences>;

/**
 * Applies a choice at once and sends one save at a time: a choice made in the
 * meantime goes with the next one.
 */
export function usePreferenceChange() {
  const { preferences, updatePreferences } = usePanelDisplaySettings();
  /** Chosen here, but not confirmed yet. */
  const [open, setOpen] = useState<PreferencePatch>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const waiting = useRef<PreferencePatch>({});
  const running = useRef(false);

  async function send() {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    try {
      while (Object.keys(waiting.current).length > 0) {
        const patch = waiting.current;
        waiting.current = {};
        try {
          await updatePreferences(patch);
        } catch (failure) {
          // It stays chosen, together with what was changed since.
          waiting.current = { ...patch, ...waiting.current };
          throw failure;
        }
        setOpen({ ...waiting.current });
      }
      setSaved(true);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  return {
    change: (patch: PreferencePatch) => {
      waiting.current = { ...waiting.current, ...patch };
      setOpen((current) => ({ ...current, ...patch }));
      setSaved(false);
      void send();
    },
    /** Goes back to what is stored after a failure. */
    discard: () => {
      waiting.current = {};
      setOpen({});
      setError(null);
    },
    error,
    retry: () => void send(),
    state: saving ? "saving" : saved ? "saved" : "idle",
    values: { ...preferences, ...open } as OperatorPreferences,
  } as const;
}
