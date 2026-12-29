import { commandLine } from "../operationText";
import { useByteCountFormatter, type ByteCountFormatter } from "../panelDisplay";
import type { JobOperation } from "../types";
import { CodeBlock, Facts, type Fact } from "../ui/display";
import { Arguments } from "./Arguments";

/**
 * What an operation does, readable at a glance: the command, the script or the
 * values that matter. Secrets that travel in it are named, never shown.
 */
export function OperationDetail({ operation }: { operation: JobOperation }) {
  const formatBytes = useByteCountFormatter();
  switch (operation.type) {
    case "shell":
      return (
        <>
          <Arguments argv={operation.argv} />
          {operation.pty && <p className="muted">Runs in a terminal.</p>}
        </>
      );
    case "shell_script":
      return (
        <CodeBlock copyLabel={null} wrap>
          {operation.script}
        </CodeBlock>
      );
    default: {
      const facts = operationFacts(operation, formatBytes);
      return facts.length > 0 ? <Facts items={facts} /> : null;
    }
  }
}

function operationFacts(
  operation: JobOperation,
  formatBytes: ByteCountFormatter,
): Fact[] {
  switch (operation.type) {
    case "file_pull":
      return [
        { label: "File", value: <code>{operation.path}</code> },
        links(operation.follow_symlinks),
      ];
    case "backup":
      return [
        {
          label: "Paths",
          value:
            operation.paths.length > 0 ? (
              <ul>
                {operation.paths.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
            ) : (
              "None"
            ),
        },
        {
          label: "Agent settings",
          value: operation.include_config ? "Included" : "Not included",
        },
        links(operation.follow_symlinks),
      ];
    case "process_start":
      return [
        { label: "Command", value: <code>{commandLine(operation.argv)}</code> },
        { label: "Directory", value: operation.cwd ?? "The agent's own" },
        {
          label: "Environment",
          value: Object.keys(operation.env).length
            ? `${Object.keys(operation.env).sort().join(", ")} (values hidden)`
            : "Nothing added",
        },
      ];
    case "process_logs":
      return [
        { label: "Process", value: operation.name },
        { label: "Up to", value: formatBytes(operation.max_bytes) },
      ];
    case "agent_update":
      return [
        { label: "From", value: <code>{operation.artifact_url}</code> },
        { label: "SHA-256", value: <code>{operation.sha256_hex}</code> },
      ];
    case "agent_update_check":
      return [
        {
          label: "From",
          value: operation.version_url ? (
            <code>{operation.version_url}</code>
          ) : (
            "The address set on each server"
          ),
        },
      ];
    case "agent_update_activate":
      return [
        { label: "SHA-256", value: <code>{operation.staged_sha256_hex}</code> },
      ];
    case "agent_update_rollback":
      return operation.rollback_sha256_hex
        ? [
            {
              label: "SHA-256",
              value: <code>{operation.rollback_sha256_hex}</code>,
            },
          ]
        : [];
    case "network_traffic_import_vnstat":
      return [
        {
          label: "Interfaces",
          value: operation.interfaces.length
            ? operation.interfaces.join(", ")
            : "All that vnStat knows",
        },
        {
          label: "Since",
          value: `${new Date(operation.start_unix * 1000).toISOString().slice(0, 10)} UTC`,
        },
      ];
    default:
      return [];
  }
}

function links(follow: boolean): Fact {
  return {
    label: "Symbolic links",
    value: follow ? "Followed" : "Not followed",
  };
}
