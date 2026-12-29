import { useCallback } from "react";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { isLeftOut } from "../../monitoring/ranking";
import { usePanelDisplaySettings } from "../../panelDisplay";
import { toast } from "../../ui/display";

/** Servers that charts skip unless somebody ticks them, kept per operator. */
export function useLeftOut(): {
  leaveOut: (id: string, left: boolean) => Promise<void>;
  leftOut: (id: string) => boolean;
} {
  const { byId } = useServers();
  const { preferences, updatePreferences } = usePanelDisplaySettings();
  const selectors = preferences.dashboard_curve_exclusions;
  const leftOut = useCallback(
    (id: string) => {
      const server = byId.get(id);
      return server !== undefined && isLeftOut(server, selectors);
    },
    [byId, selectors],
  );

  async function leaveOut(id: string, left: boolean) {
    const server = byId.get(id);
    try {
      await updatePreferences(({ dashboard_curve_exclusions: stored }) => ({
        dashboard_curve_exclusions: left
          ? [...new Set([...stored, `id:${id}`])]
          : stored.filter(
              (selector) => !server || !isLeftOut(server, [selector]),
            ),
      }));
      toast({
        title: left ? "Left out of charts" : "Included in charts again",
      });
    } catch (error) {
      toast({
        detail: errorText(error),
        title: "The setting was not saved",
        tone: "bad",
      });
    }
  }

  return { leaveOut, leftOut };
}
