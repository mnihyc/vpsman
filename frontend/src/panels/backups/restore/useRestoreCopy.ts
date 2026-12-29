import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "../../../api";
import { copiedFiles, type CopiedFile } from "../../../backups/restore";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import type { BackupArtifactRecord } from "../../../types";
import type { FileTransferSessionRecord } from "../../../typesFileTransfer";

type Receipt = { key: string; copy: CopiedFile | null; error: string | null };

/** A manual upload can have any name, and a completed copy can be far
 * behind the recent transfers of a busy fleet. Read the matching receipt.
 * After this tab sends a copy, only that exact upload can confirm it. */
export function useRestoreCopy(
  serverId: string,
  file: BackupArtifactRecord,
  copying: boolean,
) {
  const {
    dashboard: { apiToken, documentVisible },
    permissions,
  } = useConsole();
  const { sha256_hex: hash, size_bytes: size } = file;
  const enabled = !!apiToken && permissions.readJobDetails;
  const key = JSON.stringify([apiToken?.epoch, serverId, hash, size]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const confirming = useRef<string | null>(null);

  const lookup = useCallback(
    async (sessionId?: string) => {
      const params = new URLSearchParams({
        client_id: serverId,
        upload_sha256_hex: hash,
        limit: "1",
      });
      if (sessionId) params.set("session_id", sessionId);
      const transfers = await apiGet<FileTransferSessionRecord[]>(
        "/api/v1/file-transfers?" + params,
        apiToken,
      );
      return (
        copiedFiles(
          transfers,
          { sha256_hex: hash, size_bytes: size },
          serverId,
        ).find((file) => !sessionId || file.sessionId === sessionId) ?? null
      );
    },
    [apiToken, serverId, hash, size],
  );

  useEffect(() => {
    if (!enabled || copying || !documentVisible || confirming.current === key)
      return;
    const own = ++generation.current;
    void lookup()
      .then((copy) => {
        if (own === generation.current) setReceipt({ key, copy, error: null });
      })
      .catch((error) => {
        if (own === generation.current)
          setReceipt({ key, copy: null, error: errorText(error) });
      });
    return () => {
      generation.current++;
    };
  }, [enabled, copying, documentVisible, key, revision, lookup]);

  const shown = enabled && receipt?.key === key ? receipt : null;
  return {
    copy: shown?.copy ?? null,
    error: shown?.error ?? null,
    checking: enabled && !shown,
    retry: () => {
      setReceipt(null);
      setRevision((value) => value + 1);
    },
    lookup,
    // A transfer started here has its own confirmation loop. A concurrent
    // read of the newest matching file could select a different path.
    beginUpload() {
      confirming.current = key;
      generation.current++;
    },
    uploadFailed() {
      confirming.current = null;
    },
    accept(copy: CopiedFile) {
      generation.current++;
      setReceipt({ key, copy, error: null });
    },
  };
}
