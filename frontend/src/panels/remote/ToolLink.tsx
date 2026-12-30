import type { ComponentProps } from "react";
import { useNavigation } from "../../console/navigation";
import { pageForRoute } from "../../console/routes";
import { replaceHistoryEntry } from "../../historyEntryState";
import { followInApp, LinkButton } from "../../ui/controls";
import { pageUrl } from "./pageParam";

/** The tools of one server. Their pages and the tabs of a server share names. */
export type ToolId =
  | "files"
  | "processes"
  | "services"
  | "storage"
  | "terminal";

/**
 * Where a tool of a server is. From the Server page it is the next tab, from
 * Remote the next page, so nobody is sent somewhere else.
 */
export function useOpenTools() {
  const { go, href, openServer, route, serverHref } = useNavigation();
  const onServerPage = pageForRoute(route).id === "server";
  return (clientId: string) => {
    const hash = (tool: ToolId) =>
      onServerPage
        ? serverHref(clientId, tool)
        : href("Remote Operations", tool, { item: clientId });
    return {
      open: (tool: ToolId, params: Record<string, string> = {}) => {
        if (onServerPage) openServer(clientId, tool);
        else go("Remote Operations", tool, { item: clientId });
        // Unsaved work may have kept this page open.
        if (window.location.hash === hash(tool)) {
          replaceHistoryEntry(pageUrl(params));
        }
      },
      url: (tool: ToolId, params: Record<string, string> = {}) => {
        const search = new URLSearchParams(params).toString();
        return `${window.location.pathname}${search ? `?${search}` : ""}${hash(tool)}`;
      },
    };
  };
}

export function useOpenTool(clientId: string) {
  return useOpenTools()(clientId);
}

/** A button that opens another tool of the same server. */
export function ToolLink({
  children,
  clientId,
  params,
  tool,
  ...look
}: Pick<
  ComponentProps<typeof LinkButton>,
  "children" | "icon" | "size" | "variant"
> & {
  clientId: string;
  /** What to open there, such as a folder. */
  params?: Record<string, string>;
  tool: ToolId;
}) {
  const { open, url } = useOpenTool(clientId);
  return (
    <LinkButton
      {...look}
      href={url(tool, params)}
      onClick={(event) => followInApp(event, () => open(tool, params))}
    >
      {children}
    </LinkButton>
  );
}
