import { useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import { saveBlob } from "../../../saveBlob";
import { Button } from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { useRemoteBackground } from "../background";
import type { TransferRow } from "./transferRows";
import {
  readRecoverySettings,
  type TransferSettings,
} from "./recoverySettings";

export function KeepTransfer({ row }: { row: TransferRow }) {
  const { transfers } = useRemoteBackground();
  const { privilege } = useConsole();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settings = transfers.settingsFor(row.sessionId, location.origin);
  if (!settings) return null;
  async function copy() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await privilege.ensure("to copy this transfer's resume token")))
        return;
      await transfers.copyResumeToken(row.sessionId);
      setCopied(true);
    } catch {
      setError(
        "Could not copy the token. Check clipboard access and make sure this transfer is still open.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Disclosure
      label="Continue in another tab"
      needed={row.local?.state === "stopped"}
    >
      <div className="remForm">
        <p>
          Save the settings and keep the resume token separately. In Transfers,
          open Advanced transfer and load the recovery file.
        </p>
        <div className="btnRow">
          <Button
            onClick={() =>
              saveBlob(
                new Blob([JSON.stringify(settings, null, 2)], {
                  type: "application/json",
                }),
                "transfer-" + settings.sessionId + ".json",
              )
            }
          >
            Save recovery file
          </Button>
          <Button busy={busy} onClick={() => void copy()}>
            Copy resume token
          </Button>
        </div>
        {copied && (
          <Notice tone="ok">
            Token copied. Keep it private. The recovery file contains the
            settings only.
          </Notice>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Disclosure>
  );
}

/** An imported file may fill a draft. It cannot submit a job, include the
 * secret or redirect an interrupted row to a different file or server. */
export function LoadTransfer({
  row,
  onLoad,
  disabled,
}: {
  row: TransferRow | null;
  onLoad: (settings: TransferSettings) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function load(file: File) {
    setBusy(true);
    setError(null);
    try {
      const next = await readRecoverySettings(file, location.origin);
      if (
        row &&
        (next.sessionId !== row.sessionId ||
          !next.clientIds.includes(row.clientId) ||
          next.path !== row.path ||
          next.direction !== row.direction ||
          (row.sizeBytes != null && next.sizeBytes !== row.sizeBytes) ||
          (row.record?.sha256_hex && row.record.sha256_hex !== next.sha256))
      ) {
        throw new Error("The recovery file does not match this transfer.");
      }
      onLoad(next);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label="Recovery file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}
      />
      <div className="btnRow">
        <Button
          busy={busy}
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          Load recovery file
        </Button>
        <span className="muted">Use settings from an earlier transfer</span>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
    </>
  );
}
