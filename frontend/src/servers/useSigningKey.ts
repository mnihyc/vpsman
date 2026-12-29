import { useCallback } from "react";
import { useConsole } from "../console/ConsoleContext";
import type { PrivilegeMaterial } from "../privilege";

/**
 * The key to sign one try with. A signature counts only once on the control
 * plane, so every try is signed when it is sent, never before. The console may
 * have been locked since the question was opened; then it asks again.
 */
export function useSigningKey(): (
  reason: string | null,
) => Promise<PrivilegeMaterial> {
  const { ensure } = useConsole().privilege;
  return useCallback(
    async (reason) => {
      const material = await ensure(reason ?? undefined);
      if (!material) throw new Error("Unlock the console to go on.");
      return material;
    },
    [ensure],
  );
}
