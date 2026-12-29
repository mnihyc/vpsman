import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  textPayloadHashHex,
} from "../../privilege";
import { serverCount } from "../../runTargets";
import type {
  RuntimeConfigDispatchRecord,
  RuntimeRetryScope,
  RuntimeRetryTarget,
} from "../../types";
import { toast } from "../../ui/display";
import { hasPermission } from "../access/permissions";
import { configErrorText } from "./configErrors";
import { NO_CHANGE } from "./mayChange";

const IMPACT: Record<RuntimeRetryScope, string> = {
  settings: "Apply saved settings",
  tunnels: "Reapply configured tunnels",
  forwarding: "Reapply port forwarding",
  tunnels_and_forwarding: "Reapply configured tunnels and port forwarding",
};

export function useRetrySettings() {
  const confirm = useConfirm();
  const { name } = useServers();
  const { dashboard, permissions, privilege } = useConsole();
  const scopes = dashboard.operator?.scopes ?? [];
  const canChange =
    permissions.manageConfiguration && hasPermission(scopes, "config:read");
  const canRepair = hasPermission(scopes, "network:write");

  function unavailable(targets: RuntimeRetryTarget[]) {
    if (!canChange) return NO_CHANGE;
    if (!targets.length)
      return "No failed application is current for these servers.";
    if (targets.length > 1000) return "Choose up to 1,000 servers at a time.";
    if (!canRepair && targets.some((t) => t.scope !== "settings"))
      return "Applying tunnels or forwarding again needs permission to change network settings. Select just the other servers to retry them.";
    return null;
  }

  async function retry(
    targets: RuntimeRetryTarget[],
    onQueued?: (receipts: RuntimeConfigDispatchRecord[]) => void,
  ) {
    if (unavailable(targets)) return;
    const where =
      targets.length === 1
        ? name(targets[0].client_id)
        : serverCount(targets.length);
    const network = targets.some((target) => target.scope !== "settings");
    const why = `to retry settings on ${where}`;
    if (!(await privilege.ensure(why))) return;
    const accepted = await confirm({
      title: `Retry failed settings on ${where}?`,
      detail:
        "Only these failed applications will run again. Saved settings and presets stay as they are.",
      confirmLabel: "Retry failed",
      tone: network ? "warning" : "normal",
      children: (
        <div className="stack" data-gap="sm">
          <ul className="cfgRetry" aria-label="Applications to retry">
            {targets.map((target) => (
              <li key={target.client_id}>
                <strong>{name(target.client_id)}</strong> · Revision{" "}
                {target.revision}
                <div>{IMPACT[target.scope]}</div>
                <div className="muted">
                  Failed job{" "}
                  <span className="code">{target.failed_job_id}</span>
                </div>
              </li>
            ))}
          </ul>
          {network && (
            <p>
              Connections may be interrupted. Only current definitions are
              applied. If removing an old interface failed, inspect that
              interface separately.
            </p>
          )}
        </div>
      ),
      run: async () => {
        const material = await privilege.ensure(why);
        if (!material) throw new Error("Unlock to retry settings.");
        try {
          const response = await dashboard.retryRuntimeConfig({
            targets,
            confirmed: true,
            privilege_assertion: await buildPrivilegeAssertion({
              intent: canonicalDbPrivilegeIntent({
                action: "runtime_config.retry",
                target: "runtime_config",
                confirmed: true,
                payloadHash: await textPayloadHashHex(JSON.stringify(targets)),
                resolvedTargets: targets.map((target) => target.client_id),
              }),
              privilegeMaterial: material,
            }),
          });
          onQueued?.(response);
        } catch (failure) {
          void dashboard.loadRuntimeConfigApplyStates();
          throw new Error(configErrorText(failure));
        }
      },
    });
    if (accepted) toast({ title: `Retry queued for ${where}` });
  }
  return { retry, unavailable, canChange };
}
