import { useCallback, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type {
  FileBrowserEntry,
  FileOperationStatus,
} from "../../../fileBrowser";
import { toast } from "../../../ui/display";
import { ServerJobError } from "../serverJob";
import { describeTransferError } from "../transfers/transferErrors";
import { fileResultText, saveText } from "./fileActions";
import { isChangedOnServer } from "./fileErrors";
import { runFileOperation, type FileJobs } from "./fileJobs";
import {
  openItem,
  readEntry,
  readTextFile,
  type OpenedItem,
} from "./openItem";
import {
  acceptServerVersion,
  isEdited,
  openDocument,
  savedDocument,
  takeServerVersion,
  withConflict,
  type TextDocument,
} from "./textDocument";

export type OpenFile = {
  document: TextDocument;
  entry: FileBrowserEntry;
  /** The link it was opened through. */
  link: string | null;
  /** Counts up when the text was replaced from outside the editor. */
  revision: number;
};

export type OpenProblem = {
  jobId: string | null;
  path: string;
  text: string;
};

/** The one text file that is being edited, from reading it to saving it. */
export function useOpenFile({
  clientId,
  onSaved,
  serverName,
}: {
  clientId: string;
  onSaved: (entry: FileBrowserEntry) => void;
  serverName: string;
}) {
  const { dashboard, privilege } = useConsole();
  const [file, setFile] = useState<OpenFile | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<OpenProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Only the answer to the last thing that was asked for counts.
  const request = useRef(0);
  const latest = useRef({ dashboard, ensure: privilege.ensure, file, onSaved });
  latest.current = { dashboard, ensure: privilege.ensure, file, onSaved };

  const jobsFor = useCallback(
    async (reason: string): Promise<FileJobs | null> => {
      const material = await latest.current.ensure(reason);
      return (
        material && {
          clientId,
          dashboard: latest.current.dashboard,
          material,
        }
      );
    },
    [clientId],
  );

  /** Null when something else was opened meanwhile, or when it failed. */
  const open = useCallback(
    async (
      item: FileBrowserEntry | string,
    ): Promise<OpenedItem | null> => {
      const path = typeof item === "string" ? item : item.path;
      request.current += 1;
      const current = request.current;
      const jobs = await jobsFor(`to open files on ${serverName}`);
      if (!jobs || request.current !== current) return null;
      setOpening(path);
      setProblem(null);
      try {
        const opened = await openItem(
          jobs,
          typeof item === "string" ? await readEntry(jobs, item) : item,
        );
        if (request.current !== current) return null;
        if (opened.kind === "text") {
          setFile((known) => ({
            document: openDocument(opened.text),
            entry: opened.entry,
            link: opened.link,
            revision: (known?.revision ?? 0) + 1,
          }));
        }
        return opened;
      } catch (error) {
        if (request.current === current) {
          setProblem({
            jobId: error instanceof ServerJobError ? error.jobId : null,
            path,
            text: describeTransferError(error).text,
          });
        }
        return null;
      } finally {
        if (request.current === current) setOpening(null);
      }
    },
    [jobsFor, serverName],
  );

  const changeDocument = useCallback(
    (next: (document: TextDocument) => TextDocument, replaced = false) =>
      setFile(
        (known) =>
          known && {
            ...known,
            document: next(known.document),
            revision: known.revision + (replaced ? 1 : 0),
          },
      ),
    [],
  );

  /** Saves over exactly the version that was opened. True when it is done. */
  const save = useCallback(
    async (document: TextDocument): Promise<boolean> => {
      const jobs = await jobsFor(`to save files on ${serverName}`);
      if (!jobs) return false;
      setSaving(true);
      setSaveError(null);
      try {
        const operation = await saveText({
          content: document.text,
          expectedSha256Hex: document.sha256Hex,
          mode: document.mode,
          path: document.path,
        });
        if (operation.type !== "file_write_text") return false;
        let status: FileOperationStatus | null;
        try {
          status = await runFileOperation(jobs, operation);
        } catch (error) {
          const changed =
            error instanceof ServerJobError &&
            isChangedOnServer(error.detail ?? "");
          if (!changed) throw error;
          const server = await readTextFile(
            jobs,
            await readEntry(jobs, document.path),
          );
          if (!server) throw error;
          changeDocument((now) => withConflict(now, server));
          return false;
        }
        changeDocument((now) => savedDocument(now, operation, status));
        toast({ title: fileResultText(operation, status) });
        if (status?.metadata) {
          latest.current.onSaved({
            ...status.metadata,
            path: document.path,
          });
        }
        return true;
      } catch (error) {
        setSaveError(describeTransferError(error).text);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [changeDocument, jobsFor, serverName],
  );

  return {
    clearProblem: useCallback(() => setProblem(null), []),
    close: useCallback(() => {
      request.current += 1;
      setFile(null);
      setOpening(null);
      setSaveError(null);
    }, []),
    edit: useCallback(
      (text: string) => changeDocument((now) => ({ ...now, text })),
      [changeDocument],
    ),
    edited: isEdited(file?.document ?? null),
    file,
    /** Goes on editing on top of what is on the server now. */
    keepMine: useCallback(
      () => changeDocument(acceptServerVersion),
      [changeDocument],
    ),
    open,
    opening,
    problem,
    /** Overwrites the server's version, which has been seen by now. */
    replaceWithMine: useCallback(() => {
      const document = latest.current.file?.document;
      if (!document) return Promise.resolve(false);
      const accepted = acceptServerVersion(document);
      changeDocument(() => accepted);
      return save(accepted);
    }, [changeDocument, save]),
    save,
    saveError,
    saving,
    /** Gives up the own changes. */
    takeTheirs: useCallback(
      () => changeDocument(takeServerVersion, true),
      [changeDocument],
    ),
  };
}
