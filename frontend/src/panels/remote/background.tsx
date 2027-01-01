import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isRestoreCopy } from "../../backups/restore";
import { downloadVerifiedArtifact } from "../../artifactDownload";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { toast } from "../../ui/display";
import {
  cancelQuietly,
  createQuietJob,
  loadStatusOutputs,
  loadTerminal,
  loadTerminalOutput,
  outputStreamPath,
  readFilePath,
} from "./remoteApi";
import type { RunState } from "../run/runState";
import type { FileClipboard } from "./files/fileActions";
import type { ManyFilesDraft } from "./many/manyFilesForm";
import { ShellHost } from "./terminal/shellHost";
import { serversText } from "./text";
import type { TransferDraft } from "./transfers/NewTransfer";
import {
  isMoving,
  TransferManager,
  type LocalTransfer,
} from "./transfers/transferManager";

/**
 * What was entered for work that has not started yet. It waits while other
 * pages are open. Null: nobody has touched that form.
 */
type Drafts = {
  files: ManyFilesDraft | null;
  run: RunState | null;
  /** Chosen last for either of them, as an expression. Empty: none. */
  servers: string | null;
  transfer: TransferDraft | null;
};

export type RemoteBackground = {
  /** What was copied or cut on each server, until it is pasted. */
  clipboards: Map<string, FileClipboard>;
  drafts: { current: Drafts };
  shells: ShellHost;
  transfers: TransferManager;
};

const BackgroundContext = createContext<RemoteBackground | null>(null);

export function useRemoteBackground(): RemoteBackground {
  const value = useContext(BackgroundContext);
  if (!value) {
    throw new Error("Remote tools need the RemoteBackgroundProvider");
  }
  return value;
}

/**
 * Keeps shells connected and transfers running while other pages are open.
 * Mounted once around the signed-in console; the terminal itself is loaded
 * only when somebody opens one.
 */
export function RemoteBackgroundProvider({ children }: { children: ReactNode }) {
  const { dashboard, privilege } = useConsole();
  const { go, route } = useNavigation();
  const { name } = useServers();
  const [background] = useState<RemoteBackground>(() => ({
    clipboards: new Map(),
    drafts: {
      current: { files: null, run: null, servers: null, transfer: null },
    },
    shells: new ShellHost(),
    transfers: new TransferManager(),
  }));
  const { shells, transfers } = background;
  const session = dashboard.apiToken;
  const latest = useRef({ dashboard, go, name, route });
  latest.current = { dashboard, go, name, route };

  useEffect(() => {
    if (!session) return undefined;
    const data = () => latest.current.dashboard;
    shells.connect(session, {
      cancelJob: (jobId, reason) => cancelQuietly(session, jobId, reason),
      createJob: (request) => data().createJob(request),
      loadJobTargets: (jobId) => data().loadJobTargets(jobId),
      loadOutput: (clientId, sessionId, fromSeq) =>
        loadTerminalOutput(session, clientId, sessionId, fromSeq),
      loadTerminal: (clientId, sessionId) =>
        loadTerminal(session, clientId, sessionId),
    });
    transfers.connect(
      {
        cancelJob: (jobId, reason) => cancelQuietly(session, jobId, reason),
        createJob: (request) => createQuietJob(session, request),
        downloadOutputChunk: (jobId, clientId, seq) =>
          data().downloadJobOutputChunk(jobId, clientId, seq),
        loadJob: (jobId) => data().loadJob(jobId),
        loadJobTargets: (jobId) => data().loadJobTargets(jobId),
        loadOutputs: (jobId) => data().loadJobOutputs(jobId),
        loadStatusOutputs: (jobId, clientId) =>
          loadStatusOutputs(session, jobId, clientId),
        saveResult: (result) =>
          downloadVerifiedArtifact({
            apiToken: session,
            expectedSha256Hex: result.sha256Hex,
            expectedSizeBytes: result.sizeBytes,
            fileName: result.fileName,
            mode: "browser-download",
            path:
              result.kind === "file"
                ? readFilePath(result.jobId, result.clientId)
                : outputStreamPath(result.jobId, result.clientId, "stdout"),
          }),
      },
      (transfer) => {
        // The restore flow shows its own copy progress and result in place.
        if (latest.current.route.subpage.startsWith("restore") && isRestoreCopy(transfer.path)) return;
        const text = finishedText(
          transfer,
          serversText(transfer.clientIds, latest.current.name),
        );
        if (!text) return;
        toast({
          ...text,
          action:
            latest.current.route.subpage === "transfers"
              ? undefined
              : {
                  label: "Show transfers",
                  onClick: () =>
                    latest.current.go("Remote Operations", "transfers", {
                      fresh: true,
                    }),
                },
        });
      },
    );
    return () => {
      transfers.dispose();
      shells.dispose();
    };
  }, [session, shells, transfers]);

  // Every part of a transfer is signed, so it cannot go on after locking.
  const unlocked = privilege.material !== null;
  useEffect(() => {
    if (!unlocked) transfers.stopAll();
  }, [transfers, unlocked]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (
        shells.liveCount() === 0 &&
        !transfers.getSnapshot().some(isMoving)
      ) {
        return;
      }
      // Ctrl+W deletes a word in a shell and closes the tab in a browser.
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [shells, transfers]);

  return (
    <BackgroundContext.Provider value={background}>
      {children}
    </BackgroundContext.Provider>
  );
}

function finishedText(transfer: LocalTransfer, server: string) {
  const { direction, error, failedOn, fileName, state } = transfer;
  const note =
    failedOn.length > 0
      ? `Not on ${failedOn.length} of them. ${failedOn[0].text}`
      : transfer.note;
  switch (state) {
    case "done":
      return direction === "upload"
        ? {
            detail: note ?? undefined,
            title: `Uploaded ${fileName} to ${server}`,
            tone: note ? ("warn" as const) : ("ok" as const),
          }
        : { title: `Downloaded ${fileName}`, tone: "ok" as const };
    case "skipped":
      return {
        detail: "A file with this name already exists and was left as it was.",
        title: `${fileName} was not uploaded`,
        tone: "warn" as const,
      };
    case "failed":
      return {
        detail: error?.text,
        title:
          direction === "upload"
            ? `Could not upload ${fileName}`
            : `Could not download ${fileName}`,
        tone: "bad" as const,
      };
    default:
      return null;
  }
}
