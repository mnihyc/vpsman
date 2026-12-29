import { useState } from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useServers } from "../../../console/navigation";
import { errorText } from "../../../errorText";
import { useByteCountFormatter } from "../../../panelDisplay";
import { nothingToRunText, planRun, serverCount } from "../../../runTargets";
import type { AgentView } from "../../../types";
import { useRemoteBackground } from "../background";
import { normalizePath } from "../files/paths";
import { uploadPlan, readSpeedLimit } from "../transfers/transferChoice";
import { sendDestination, type ManyFilesForm } from "./manyFilesForm";

/** Names that fit into the question; the rest is counted. */
const NAMES_SHOWN = 12;

/**
 * Sends a file that is too large for one job, or has a speed limit, to many
 * servers. It goes on in the background, listed under Transfers. Servers that
 * are offline cannot take part: every part needs an answer from everybody.
 */
export function useSendInParts() {
  const { dashboard, privilege } = useConsole();
  const { go } = useNavigation();
  const { name } = useServers();
  const { transfers } = useRemoteBackground();
  const confirm = useConfirm();
  const formatBytes = useByteCountFormatter();
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(form: ManyFilesForm, selectorExpression: string) {
    const { file } = form;
    if (!file) return;
    setError(null);
    setPreparing(true);
    try {
      const reason = `to send ${file.name}`;
      if (!(await privilege.ensure(reason))) return;
      const { targets } = await dashboard.resolveJobTargets({
        selector_expression: selectorExpression,
      });
      const plan = planRun(targets, { leaveOutOffline: true });
      const nothing = nothingToRunText(plan);
      if (nothing) throw new Error(nothing);
      const { kbps: rateLimitKbps } = readSpeedLimit(form.speedLimit);
      const travel = uploadPlan(file.size, { rateLimitKbps }, formatBytes);
      if (travel.kind === "refused") throw new Error(travel.reason);
      const servers = plan.submitted;
      const path = normalizePath(sendDestination(form));
      const leftOut = targets.length - servers.length;
      setPreparing(false);
      const sent = await confirm({
        confirmLabel: `Send to ${serverCount(servers.length)}`,
        detail: [
          `It is saved as ${path}.`,
          form.existing === "replace"
            ? "Where such a file exists it is replaced, and what is in it now is lost."
            : "Where such a file exists it is left as it is.",
          "It goes in many small parts. This page can be left, but the browser tab has to stay open.",
        ].join(" "),
        items: [
          { label: "File", value: `${file.name}, ${formatBytes(file.size)}` },
          { label: "Servers", value: names(servers, name) },
          ...(leftOut > 0
            ? [
                {
                  label: "Left out",
                  value: `${serverCount(leftOut)} that cannot be reached now`,
                },
              ]
            : []),
        ],
        run: async () => {
          // The unlock may have ended while the question was open.
          const material = await privilege.ensure(reason);
          if (!material) throw new Error("The console is still locked.");
          const [first, ...others] = servers.map((server) => server.id);
          transfers.upload(
            {
              clientId: first,
              file,
              material,
              options: {
                existingPolicy: form.existing,
                group: form.group,
                mode: form.fileMode,
                owner: form.owner,
                ownershipPolicy: form.ownershipPolicy,
                rateLimitKbps,
              },
              path,
              plan: travel,
            },
            { alsoTo: others },
          );
        },
        title: `Send ${file.name} to ${serverCount(servers.length)}?`,
        tone: form.existing === "replace" ? "danger" : "normal",
      });
      if (sent) go("Remote Operations", "transfers");
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setPreparing(false);
    }
  }

  return { error, preparing, send };
}

function names(
  servers: readonly AgentView[],
  name: (clientId: string) => string,
): string {
  const shown = servers.slice(0, NAMES_SHOWN).map((server) => name(server.id));
  const rest = servers.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}
