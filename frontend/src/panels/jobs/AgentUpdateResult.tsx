import { switchBuildRun } from "../../agentUpdates/agentBuilds";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { parsedResult } from "../../jobData";
import { baseJobType } from "../../jobLabels";
import { isObject } from "../../jsonObject";
import { useByteCountFormatter } from "../../panelDisplay";
import type { JobTargetRecord } from "../../types";
import { Button } from "../../ui/controls";
import { CopyValue, Facts } from "../../ui/display";

const UPDATE_TYPES = new Set([
  "agent_update",
  "agent_update_check",
  "agent_update_activate",
  "agent_update_rollback",
]);

function field(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** One operation may send several distinct status records before it finishes. */
export function readAgentUpdate(command: string, text: string) {
  if (!UPDATE_TYPES.has(baseJobType(command))) return null;
  const data = parsedResult(text);
  const records = (Array.isArray(data) ? data : [data]).filter(isObject);
  const check = records.find((item) => item.type === "agent_update_check");
  const staged = records.find(
    (item) => item.type === "agent_update" && item.status === "staged",
  );
  const activation = records.find(
    (item) => item.type === "agent_update_activation",
  );
  const rollback = records.find(
    (item) => item.type === "agent_update_rollback",
  );
  const heartbeat = records.find(
    (item) => item.type === "agent_update_activation_heartbeat",
  );
  const hash =
    field(heartbeat?.artifact_sha256_hex) ??
    field(rollback?.rollback_sha256_hex) ??
    field(activation?.sha256_hex) ??
    field(staged?.sha256_hex) ??
    field(check?.sha256_hex);
  const digest = hash && /^[a-f0-9]{64}$/i.test(hash) ? hash : null;
  const before = field(check?.current_version);
  const candidate = field(check?.candidate_version);
  const asset = field(check?.asset);
  if (!before && !candidate && !asset && !digest) return null;
  return {
    before,
    candidate,
    asset,
    digest,
    size: typeof staged?.size_bytes === "number" ? staged.size_bytes : null,
    // Use the last record. An earlier stage event followed by a switch
    // must never offer a second activation.
    staged: Boolean(
      staged && records[records.length - 1] === staged && !activation && !heartbeat,
    ),
    verified: heartbeat?.code === "agent_update_restart_heartbeat_verified",
    manual: (activation ?? rollback)?.restart === "manual_restart_required",
    expected: field(heartbeat?.staged_sha256_hex),
  };
}

export function AgentUpdateResult({
  receipt,
  target,
}: {
  receipt: NonNullable<ReturnType<typeof readAgentUpdate>>;
  target: JobTargetRecord;
}) {
  const { openRun, permissions } = useConsole();
  const bytes = useByteCountFormatter();
  const server = useServers().byId.get(target.client_id);
  const {
    asset,
    before,
    candidate,
    digest,
    expected,
    manual,
    staged,
    verified,
  } = receipt;
  const completed = target.status === "completed";
  return (
    <section>
      <Facts
        items={[
          before !== null && { label: "Version before", value: before },
          candidate !== null &&
            candidate !== before && { label: "Release", value: candidate },
          asset !== null && { label: "File", value: <code>{asset}</code> },
          receipt.size !== null && {
            label: "Downloaded",
            value: bytes(receipt.size),
          },
          digest !== null && {
            label: verified && completed ? "Verified SHA-256" : "File SHA-256",
            value: <CopyValue label="file SHA-256" value={digest} />,
          },
          expected !== null &&
            expected !== digest && {
              label: "Expected SHA-256",
              value: <CopyValue label="expected SHA-256" value={expected} />,
            },
          completed &&
            manual && {
              label: "Activation",
              value: "The next agent restart uses this build.",
            },
        ]}
      />
      {completed && staged && digest && server && permissions.runJobs && (
        <div>
          <Button
            size="sm"
            onClick={() =>
              openRun(switchBuildRun({ artifact_sha256_hex: digest }, [server]))
            }
          >
            Switch this server to the downloaded build
          </Button>
        </div>
      )}
    </section>
  );
}
