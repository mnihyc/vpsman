import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useServers } from "../../../console/navigation";
import type {
  PortForwardMutationResponse,
  PortForwardRuleRecord,
} from "../../../types";
import { Button } from "../../../ui/controls";
import { Empty, toast } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { useQueryParams } from "../../../monitoring/queryState";
import { missedText, type ForwardActions } from "./forwardActions";
import { ForwardDetails } from "./ForwardDetails";
import {
  draftOfRule,
  duplicateName,
  newForwardDraft,
  type ForwardDraft,
} from "./forwardDraft";
import { ForwardEditor } from "./ForwardEditor";
import { useForwardRows, type ForwardRow } from "./useForwardRows";

/** What the address opens over the list: a rule, or the form for one. */
export function ForwardSheets({
  actions,
  listTab,
}: {
  actions: ForwardActions;
  /** The filter of the list behind the sheets. */
  listTab: string | null;
}) {
  const { dashboard } = useConsole();
  const { go, leave, route } = useNavigation();
  const { name } = useServers();
  const [params] = useQueryParams();
  const { loaded, rows } = useForwardRows();
  const row = rows.find((candidate) => candidate.id === route.item);
  const form = useOpenedForm(
    route.item === null
      ? route.tab === "new"
        ? "new"
        : null
      : route.tab === "edit" || route.tab === "copy"
        ? `${route.tab}:${route.item}`
        : null,
    () => {
      if (route.item === null) {
        return {
          editing: null,
          initial: newForwardDraft(params.get("server") ?? ""),
        };
      }
      if (!row || row.rule.deleted_at) return null;
      return route.tab === "edit"
        ? { editing: row.rule, initial: draftOfRule(row.rule) }
        : {
            editing: null,
            initial: {
              ...draftOfRule(row.rule),
              name: duplicateName(row.rule, dashboard.portForwardRules),
            },
          };
    },
  );
  const close = () => leave("Network", "port_forwards", { tab: listTab });
  const closeForm = () =>
    leave("Network", "port_forwards", {
      item: route.item,
      tab: route.item ? null : listTab,
    });
  // Whoever is editing it keeps the form and learns about it when saving.
  const gone = useGoneRow(row, loaded && !form ? route.item : null);
  useEffect(() => {
    if (!gone) return;
    if (!actions.dropped(gone.id)) {
      toast({ title: `${gone.rule.name} was removed` });
    }
    close();
    // One message for one rule, however often the page renders meanwhile.
  }, [gone?.id]);

  function saved(response: PortForwardMutationResponse, isNew: boolean) {
    const { rule, sync } = response;
    const done = isNew ? "created" : "saved";
    const missed = missedText([{ client_id: rule.client_id, sync }], name);
    if (missed) {
      actions.setReport({
        detail: missed,
        retry:
          "configuration_error" in rule
            ? undefined
            : {
                label: "Send again",
                run: () => void actions.run("reapply", [rule]),
              },
        title: `${rule.name} ${done}, but the server was not told`,
        tone: "warn",
      });
    } else {
      toast({ title: `${rule.name} ${done}` });
    }
    if (isNew) {
      go("Network", "port_forwards", {
        force: true,
        item: rule.id,
        replace: true,
      });
    } else closeForm();
  }

  if (form) {
    return (
      <ForwardEditor
        editing={form.editing}
        initial={form.initial}
        key={form.key}
        onClose={closeForm}
        onSaved={(response) => saved(response, form.editing === null)}
      />
    );
  }
  if (row) {
    return <ForwardDetails actions={actions} onClose={close} row={row} />;
  }
  return (
    <Sheet
      onClose={close}
      open={route.item !== null && loaded && !gone}
      title="Rule not found"
    >
      <Empty
        actions={<Button onClick={close}>All rules</Button>}
        title="This rule no longer exists"
      />
    </Sheet>
  );
}

/**
 * The rule that was open a moment ago and has left the list since, because it
 * was forgotten or its server confirmed the removal.
 */
function useGoneRow(
  row: ForwardRow | undefined,
  item: string | null,
): ForwardRow | null {
  const last = useRef<ForwardRow | null>(null);
  if (row) last.current = row;
  return !row && item !== null && last.current?.id === item
    ? last.current
    : null;
}

type OpenedForm = {
  editing: PortForwardRuleRecord | null;
  initial: ForwardDraft;
  key: string;
};

/**
 * Starts a form once per visit. A newer version of the rule must neither
 * change the draft nor slip into what is saved.
 */
function useOpenedForm(
  key: string | null,
  start: () => Omit<OpenedForm, "key"> | null,
): OpenedForm | null {
  const [visits] = useState({ count: 0 });
  const opened = useRef<(OpenedForm & { of: string }) | null>(null);
  if (key === null) {
    opened.current = null;
  } else if (opened.current?.of !== key) {
    const started = start();
    visits.count += 1;
    opened.current = started && {
      ...started,
      key: `${key}:${visits.count}`,
      of: key,
    };
  }
  return opened.current;
}
