import { useEffect, useRef } from "react";
import { parentPath } from "../files/paths";
import { useLocalTransfers } from "./useTransfers";

/** Reads the open folder again when an upload into it has arrived. */
export function UploadWatcher({
  clientId,
  folder,
  onArrived,
}: {
  clientId: string;
  folder: string;
  onArrived: () => void;
}) {
  const transfers = useLocalTransfers(clientId);
  const arrived = transfers.filter(
    ({ direction, path, state }) =>
      direction === "upload" && state === "done" && parentPath(path) === folder,
  ).length;
  const seen = useRef({ arrived, folder });
  const latest = useRef(onArrived);
  latest.current = onArrived;
  useEffect(() => {
    const before = seen.current;
    seen.current = { arrived, folder };
    if (before.folder !== folder || arrived <= before.arrived) return undefined;
    // Several small files arrive within moments of each other.
    const timer = window.setTimeout(() => latest.current(), 300);
    return () => window.clearTimeout(timer);
  }, [arrived, folder]);
  return null;
}
