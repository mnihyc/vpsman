import { Folder, Play, SquareTerminal, type LucideIcon } from "lucide-react";
import { useMemo, useRef } from "react";
import type { ConsoleDataGridAction } from "../components/ConsoleDataGrid";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { openChangeFlow } from "../panels/config/changeFlowStart";
import { quoteSelectorValue } from "../searchExpression";
import { exactServerExpression } from "../serverChoice";
import { handServersTo } from "../serverHandover";
import type { AgentView } from "../types";
import { toast } from "../ui/display";
import { blockedReason, type ServerAction } from "./serverActions";
import type { ServerRow } from "./serverRow";
import { useServerAccess } from "./useServerAccess";
import { useServerActions } from "./useServerActions";

type Action = ConsoleDataGridAction<ServerRow>;

const EDIT_TAGS = "Edit tags";

/**
 * The bar above the list, about the selected servers. It starts with the same
 * buttons for one server and for many, so they stay put while more are ticked.
 */
export function useSelectionActions({
  onCompare,
  onEditTags,
  rowActions,
  single,
}: {
  onCompare: (serverIds: string[]) => void;
  onEditTags: (serverIds: string[]) => void;
  /** The menu of one server, which a single selection offers as well. */
  rowActions: Action[];
  single: boolean;
}): Action[] {
  const navigation = useNavigation();
  const { go } = navigation;
  const { runReason, writeReason } = useServerAccess();
  const { backUp, lifecycle, run, share, updateAgents } =
    useSharedActions(true);
  return useMemo(() => {
    const configure: Action = {
      label: "Configure",
      onSelect: (rows) => openChangeFlow(navigation, expressionOf(rows)),
    };
    if (single) {
      const own = (label: string) =>
        rowActions.filter((action) => action.label === label);
      const first = [run, ...own("Files"), ...own(EDIT_TAGS), configure];
      return [
        ...first,
        ...rowActions.filter((action) => !named(first, action)),
      ];
    }
    return [
      run,
      {
        ...permitted(runReason),
        label: "Files",
        onSelect: (rows) => {
          handServersTo("run.files", expressionOf(rows));
          go("Remote Operations", "bulk_files");
        },
      },
      {
        ...permitted(writeReason),
        label: EDIT_TAGS,
        onSelect: (rows) => onEditTags(rows.map((row) => row.id)),
      },
      configure,
      backUp,
      updateAgents,
      {
        label: "Compare",
        onSelect: (rows) => onCompare(rows.map((row) => row.id)),
      },
      share,
      {
        label: "Copy IDs",
        onSelect: (rows) =>
          copy(
            rows.map((row) => row.id),
            "ID",
            "IDs",
          ),
        separatorBefore: true,
      },
      {
        ...NO_ADDRESS,
        label: "Copy IP addresses",
        onSelect: (rows) =>
          copy(
            rows.flatMap((row) => row.server.last_ip ?? []),
            "IP address",
            "IP addresses",
          ),
      },
      {
        label: "Copy as filter",
        onSelect: (rows) => copyText(expressionOf(rows), "Filter copied"),
      },
      {
        label: "Copy tag query",
        onSelect: (rows) => copyTagQuery(rows),
        disabled: (rows) => rows.every((row) => !row.server.tags.length),
      },
      ...lifecycle,
    ];
  }, [
    backUp,
    go,
    lifecycle,
    navigation,
    onCompare,
    onEditTags,
    rowActions,
    run,
    runReason,
    share,
    single,
    updateAgents,
    writeReason,
  ]);
}

function named(actions: readonly Action[], { label }: Action): boolean {
  return actions.some((action) => action.label === label);
}

type OneServerDialogs = {
  onEditTags: (serverIds: string[]) => void;
  onRename: (server: AgentView) => void;
};

/** The menu of one server in the list. */
export function useRowActions(dialogs: OneServerDialogs): Action[] {
  const { openServer } = useNavigation();
  const { backUp, lifecycle, run, share, updateAgents } =
    useSharedActions(false);
  const { editTags, rename } = useIdentityActions(dialogs);
  const openTraffic = useOpenTraffic();
  return useMemo(() => {
    const open = (
      label: string,
      tab: string | null,
      quick?: LucideIcon,
    ): Action => ({
      label,
      onSelect: ([row]) => openServer(row.id, tab),
      quick,
    });
    return [
      open("Open", null),
      open("Terminal", "terminal", SquareTerminal),
      open("Files", "files", Folder),
      open("Processes", "processes"),
      run,
      { ...rename, separatorBefore: true },
      editTags,
      openTraffic,
      backUp,
      updateAgents,
      share,
      {
        label: "Copy name",
        onSelect: ([row]) => copyText(row.server.display_name, "Name copied"),
        separatorBefore: true,
      },
      {
        label: "Copy tag query",
        onSelect: copyTagQuery,
        disabled: ([row]) => !row.server.tags.length,
      },
      { label: "Copy ID", onSelect: ([row]) => copyText(row.id, "ID copied") },
      {
        ...NO_ADDRESS,
        label: "Copy IP address",
        onSelect: ([row]) =>
          copyText(row.server.last_ip ?? "", "IP address copied"),
      },
      ...lifecycle,
    ];
  }, [
    backUp,
    editTags,
    lifecycle,
    openServer,
    openTraffic,
    rename,
    run,
    share,
    updateAgents,
  ]);
}

/** The menu on a server's own page, where tabs and addresses are in sight. */
export function usePageMenu({
  onDeleted,
  ...dialogs
}: OneServerDialogs & { onDeleted: () => void }): Action[] {
  const { backUp, lifecycle, updateAgents } = useSharedActions(
    false,
    onDeleted,
  );
  const { editTags, rename } = useIdentityActions(dialogs);
  return useMemo(
    () => [rename, editTags, backUp, updateAgents, ...lifecycle],
    [backUp, editTags, lifecycle, rename, updateAgents],
  );
}

function useIdentityActions({ onEditTags, onRename }: OneServerDialogs) {
  const { writeReason } = useServerAccess();
  return useMemo(
    (): Record<"editTags" | "rename", Action> => ({
      editTags: {
        ...permitted(writeReason),
        label: EDIT_TAGS,
        onSelect: ([row]) => onEditTags([row.id]),
      },
      rename: {
        ...permitted(writeReason),
        label: "Rename",
        onSelect: ([row]) => onRename(row.server),
      },
    }),
    [onEditTags, onRename, writeReason],
  );
}

function useOpenTraffic(): Action {
  const { go } = useNavigation();
  return useMemo(
    () => ({
      label: "Traffic & billing",
      onSelect: ([row]) => go("Config", "rules", { item: row.id }),
    }),
    [go],
  );
}

/** What can be done to one server as well as to many. */
function useSharedActions(
  several: boolean,
  onDeleted?: () => void,
): {
  backUp: Action;
  lifecycle: Action[];
  run: Action;
  share: Action;
  updateAgents: Action;
} {
  const { openRun } = useConsole();
  const { go } = useNavigation();
  const { runReason, writeReason } = useServerAccess();
  const { backUp, start, updateAgents } = useServerActions();
  const deleted = useRef(onDeleted);
  deleted.current = onDeleted;
  return useMemo(() => {
    const act = (
      action: ServerAction,
      label: string,
      denied: string | null,
      more: Partial<Action> = {},
    ): Action => {
      const why = (rows: ServerRow[]) =>
        denied ?? blockedReason(action, rows.map(serverOf));
      return {
        ...more,
        description: (rows) => why(rows) ?? "",
        disabled: (rows) => why(rows) !== null,
        label,
        onSelect: async (rows) => {
          const changed = await start(action, rows.map(serverOf));
          if (action === "delete" && changed?.length) deleted.current?.();
        },
      };
    };
    return {
      backUp: {
        ...permitted(runReason),
        label: "Back up now",
        onSelect: (rows) => backUp(expressionOf(rows)),
      },
      lifecycle: [
        act("suspend", several ? "Suspend servers" : "Suspend", writeReason, {
          // Lifting replaces it where every server is suspended already.
          hidden: (rows) => rows.every((row) => row.state.key === "suspended"),
          separatorBefore: true,
        }),
        act("lift", "Lift suspension", writeReason, {
          hidden: (rows) => !rows.some((row) => row.state.key === "suspended"),
        }),
        act("restart", several ? "Restart agents" : "Restart agent", runReason),
        act("stop", several ? "Stop agents" : "Stop agent", runReason),
        act("delete", several ? "Delete servers" : "Delete", writeReason, {
          separatorBefore: true,
          tone: "danger",
        }),
      ],
      run: {
        ...permitted(runReason),
        label: "Run command",
        quick: Play,
        onSelect: (rows) =>
          openRun({
            selectorExpression: expressionOf(rows),
            fixedClientIds: rows.map((row) => row.id),
          }),
      },
      share: {
        label: "Share",
        onSelect: (rows) => {
          handServersTo("monitoring.shared", expressionOf(rows));
          go("Observability", "shared_views", { tab: "new" });
        },
      },
      updateAgents: {
        ...permitted(runReason),
        keepVisible: true,
        label: several ? "Update agents" : "Update agent",
        onSelect: (rows) => updateAgents(rows.map(serverOf)),
      },
    };
  }, [
    backUp,
    go,
    openRun,
    runReason,
    several,
    start,
    updateAgents,
    writeReason,
  ]);
}

function permitted(reason: string | null): Partial<Action> {
  return reason === null
    ? {}
    : { description: () => reason, disabled: () => true };
}

const NO_ADDRESS: Partial<Action> = {
  description: () => "No address is known yet",
  disabled: (rows) => !rows.some((row) => row.server.last_ip),
};

function serverOf(row: ServerRow): AgentView {
  return row.server;
}

function copyTagQuery(rows: readonly ServerRow[]) {
  const tags = [...new Set(rows.flatMap((row) => row.server.tags))];
  return copyText(
    tags.map((tag) => `tag:${quoteSelectorValue(tag)}`).join(" || "),
    "Tag query copied",
  );
}

function expressionOf(rows: readonly ServerRow[]): string {
  return exactServerExpression(rows.map((row) => row.id));
}

function copy(values: string[], one: string, many: string): void {
  void copyText(
    values.join("\n"),
    values.length === 1 ? `${one} copied` : `${values.length} ${many} copied`,
  );
}

async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast({ title: done, tone: "ok" });
  } catch {
    toast({
      detail: "Your browser blocked clipboard access.",
      title: "Could not copy",
      tone: "bad",
    });
  }
}
