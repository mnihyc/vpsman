import { useCallback, useEffect, useState } from "react";
import { apiGet, ApiResponseError } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";

/** Look through a recent-list boundary for one explicitly linked record.
 * Only use the reply for the address and account that asked for it. */
export function useRecordById<T>(endpoint: string, id: string | null) {
  const { apiToken } = useConsole().dashboard;
  const key =
    id && apiToken ? JSON.stringify([apiToken.epoch, endpoint, id]) : null;
  const [reply, setReply] = useState<{
    key: string;
    value: T | null;
    error: string | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    if (!key || !id || !apiToken) return;
    let active = true;
    apiGet<T>(endpoint + "/" + encodeURIComponent(id), apiToken)
      .then((value) => {
        if (active) setReply({ key, value, error: null });
      })
      .catch((error) => {
        if (active)
          setReply({
            key,
            value: null,
            error:
              error instanceof ApiResponseError && error.status === 404
                ? "This record is no longer available."
                : errorText(error),
          });
      });
    return () => {
      active = false;
    };
  }, [key, id, endpoint, apiToken, revision]);
  const current = key === reply?.key ? reply : null;
  return {
    loading: !!key && !current,
    value: current?.value ?? null,
    error: current?.error ?? null,
    retry,
  };
}
