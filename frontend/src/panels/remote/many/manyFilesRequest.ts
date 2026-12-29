import { useEffect, useState } from "react";
import { handServersTo } from "../../../serverHandover";
import type { ManyFilesForm } from "./manyFilesForm";

/** The page for many servers, as the address and its tabs know it. */
export const MANY_FILES_PAGE = "run.files";

/** What another page has filled in: the action, and whatever it knows. */
export type ManyFilesRequest = Partial<ManyFilesForm> &
  Pick<ManyFilesForm, "action">;

let requested: ManyFilesRequest | null = null;

/** Call it right before opening the page. Used once and never stored. */
export function requestManyFiles(
  request: ManyFilesRequest,
  selectorExpression: string,
): void {
  requested = request;
  handServersTo(MANY_FILES_PAGE, selectorExpression);
}

export function useManyFilesRequest(): ManyFilesRequest | null {
  const [request, setRequest] = useState(() => requested);
  // Only once the page is really there: a render can be thrown away. The page
  // may stay for another visit, which then starts with an empty form.
  useEffect(() => {
    requested = null;
    setRequest(null);
  }, []);
  return request;
}
