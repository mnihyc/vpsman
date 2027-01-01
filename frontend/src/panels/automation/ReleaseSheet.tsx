import {
  downloadBuildRun,
  rollBackRun,
  switchBuildRun,
} from "../../agentUpdates/agentBuilds";
import { LazyDetails } from "../../components/RequestDetails";
import { useConsole } from "../../console/ConsoleContext";
import { formatByteCount } from "../../telemetryMetrics";
import type { AgentUpdateReleaseRecord } from "../../types";
import { Button } from "../../ui/controls";
import { CopyValue, Facts, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";

const NO_RUN = "Your account may not run jobs";

/** One registered build: what it is, and the servers it can be used on. */
export function ReleaseSheet({
  onClose,
  release,
}: {
  onClose: () => void;
  /** Null keeps the sheet closed. */
  release: AgentUpdateReleaseRecord | null;
}) {
  const { openRun, permissions } = useConsole();
  const denied = permissions.runJobs ? null : NO_RUN;
  return (
    <Sheet
      footer={
        release && (
          <>
            <Button
              disabledReason={
                denied ??
                (release.rollback_artifact_sha256_hex
                  ? null
                  : "No roll-back file is registered for this build")
              }
              onClick={() =>
                openRun(rollBackRun([], release.rollback_artifact_sha256_hex))
              }
              tooltip="Puts the registered roll-back file back"
            >
              Roll back
            </Button>
            <Button
              disabledReason={denied}
              onClick={() => openRun(switchBuildRun(release))}
              tooltip="For servers that have downloaded this build"
            >
              Switch servers
            </Button>
            <Button
              disabledReason={denied}
              onClick={() => openRun(downloadBuildRun(release))}
              tooltip="Provide its HTTPS address. The file hash is already set"
              variant="primary"
            >
              Download to servers
            </Button>
          </>
        )
      }
      onClose={onClose}
      open={release !== null}
      size="lg"
      title={release ? `${release.name} ${release.version}` : "Build"}
    >
      {release && (
        <div className="autoSheet">
          <Facts
            items={[
              { label: "Channel", value: release.channel },
              {
                label: "Registered",
                value: <Time value={release.created_at} />,
              },
              {
                label: "Size",
                value:
                  release.size_bytes === null
                    ? "Not given"
                    : formatByteCount(release.size_bytes),
              },
              {
                label: "Roll-back file",
                value: release.rollback_artifact_sha256_hex
                  ? "Registered"
                  : "None",
              },
              release.notes ? { label: "Notes", value: release.notes } : null,
            ]}
          />
          <LazyDetails>
            {() => (
              <Facts
                items={[
                  {
                    label: "ID",
                    value: <CopyValue label="ID" value={release.id} />,
                  },
                  hash("File, SHA-256", release.artifact_sha256_hex),
                  hash("Address, SHA-256", release.artifact_url_sha256_hex),
                  hash(
                    "Roll-back file, SHA-256",
                    release.rollback_artifact_sha256_hex,
                  ),
                  hash(
                    "Roll-back address, SHA-256",
                    release.rollback_artifact_url_sha256_hex,
                  ),
                ]}
              />
            )}
          </LazyDetails>
        </div>
      )}
    </Sheet>
  );
}

function hash(label: string, value: string | null) {
  return value
    ? { label, value: <CopyValue label={label} value={value} /> }
    : null;
}
