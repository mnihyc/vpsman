import type { ComponentProps } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton } from "../../console/navigation";
import { Button } from "../../ui/controls";

export const NO_CHANGE = "Your account may not change the configuration";

/** Whether this account may change agent settings, presets and plan values. */
export function useMayChange(): boolean {
  return useConsole().permissions.manageConfiguration;
}

/** Leads to where something is changed, or says why that is not possible. */
export function ChangeLink(link: ComponentProps<typeof RouteButton>) {
  return useMayChange() ? (
    <RouteButton {...link} />
  ) : (
    <Button disabledReason={NO_CHANGE} icon={link.icon} variant={link.variant}>
      {link.children}
    </Button>
  );
}
