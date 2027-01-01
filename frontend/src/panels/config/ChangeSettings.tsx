import { useMemo, useState } from "react";
import { useHistoryEntryState } from "../../historyEntryState";
import { ServerPicker } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
  useUnsavedGuard,
} from "../../console/navigation";
import {
  agentsMatchingExpression,
  parseSearchExpression,
  vpsRuleSearchUnavailable,
} from "../../searchExpression";
import type { RuntimeConfigDispatchRecord } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { usePageHeading } from "../../ui/page";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import { ApplyResult } from "./ApplyResult";
import {
  rememberChangeServers,
  rememberedChangeServers,
  type ChangeKind,
} from "./changeFlowStart";
import {
  PresetStep,
  SettingsStep,
  TemplateStep,
  TextStep,
  type ChangeStepProps,
} from "./ChangeSteps";
import { NO_CHANGE, useMayChange } from "./mayChange";
import { FootProvider } from "./ReviewFoot";
import {
  NO_SETTINGS_CHANGE,
  withEditsOfText,
  withoutSide,
  withTextOfEdits,
} from "./settingsChange";
import { serverCount } from "../../runTargets";
import { exactServerExpression } from "../../serverChoice";
import { TrafficManyForm } from "./TrafficManyForm";
import type { SavedChange } from "./useApplyProgress";

const KINDS: ReadonlyArray<{ label: string; value: ChangeKind }> = [
  { label: "Agent settings", value: "settings" },
  { label: "Preset", value: "preset" },
  { label: "Traffic & billing", value: "traffic" },
  { label: "Template", value: "template" },
  { label: "Text", value: "text" },
];

const GUIDE: Record<ChangeKind, string> = {
  settings:
    "Change individual values. For shared settings that stay linked, choose Preset. For a one-time patch, choose Template or Text.",
  preset:
    "Link servers to a preset. Later edits to that preset will reach the same servers.",
  traffic:
    "Set or clear plan details and counting rules on the control plane. No agent work is needed.",
  template:
    "Fill in a reusable template once. Editing the template later leaves these servers unchanged.",
  text: "Apply a TOML patch once. Other settings keep their current values.",
};

/** The tab names the kind and may name a preset: "preset-<id>". */
function startOf(tab: string | null): {
  kind: ChangeKind;
  presetId: string | null;
} {
  const [name, ...rest] = (tab ?? "").split("-");
  return {
    kind: KINDS.find((kind) => kind.value === name)?.value ?? "settings",
    presetId: rest.join("-") || null,
  };
}

/** One change for any number of servers: what, where, review, and the result. */
export function ChangeSettings() {
  const { href } = useNavigation();
  usePageHeading({
    parent: { href: href("Config"), label: "Configuration" },
    title: "Change settings",
  });
  return useMayChange() ? (
    <ChangeFlow />
  ) : (
    <Empty
      actions={<RouteButton view="Config">Show the servers</RouteButton>}
      title={NO_CHANGE}
    />
  );
}

function ChangeFlow() {
  const { route, setTab } = useNavigation();
  const { scope, dashboard } = useConsole();
  const { kind, presetId } = startOf(route.tab);
  const [expression, setExpression] = useState(rememberedChangeServers);
  const [serversProblem, setServersProblem] = useState<string | null>(null);
  // Back from one job returns to the other servers and the same revisions.
  // Only process memory holds the receipt, never the address or disk.
  const [result, setResult] = useHistoryEntryState<
    (SavedChange & { title: string }) | null
  >(
    `config.result.${dashboard.operator?.id}`,
    null,
    Boolean(dashboard.operator),
  );
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [drafts, setDrafts] = useState<readonly ChangeKind[]>([]);
  // Values and text are two ways to write one change, so it follows the switch.
  const [change, setChange] = useState(NO_SETTINGS_CHANGE);
  const [shownKind, setShownKind] = useState(kind);
  if (kind !== shownKind) {
    setShownKind(kind);
    if (kind === "text") setChange(withTextOfEdits);
    if (kind === "settings") setChange(withEditsOfText);
  }
  // A kind that has been opened keeps its draft while another one is in view.
  const [opened, setOpened] = useState<readonly ChangeKind[]>([kind]);
  if (!result && !opened.includes(kind)) setOpened([...opened, kind]);
  const [startPreset, setStartPreset] = useState(presetId);
  if (presetId && presetId !== startPreset) setStartPreset(presetId);
  const matching = useMatchingServers(expression);

  useUnsavedGuard(
    drafts.length > 0 || change.edits.length > 0 || change.text.trim() !== "",
    "A change has not been applied yet.",
    // Every kind keeps its draft while another one is in view.
    (next) => next.subpage === "bulk_patch",
  );

  function chooseServers(next: string) {
    setExpression(next);
    setServersProblem(null);
    rememberChangeServers(next);
  }

  function finish(done: ChangeKind) {
    setDrafts((current) => current.filter((entry) => entry !== done));
    if (done === "settings" || done === "text") {
      setChange((current) =>
        withoutSide(current, done === "text" ? "text" : "edits"),
      );
    }
    // Its form starts empty the next time it is opened.
    setOpened((current) => current.filter((entry) => entry !== done));
  }

  function stepProps(of: ChangeKind): ChangeStepProps {
    return {
      clientIds: matching ?? [],
      expression: expression.trim(),
      onDraft: (draft) =>
        setDrafts((current) =>
          current.includes(of) === draft
            ? current
            : draft
              ? [...current, of]
              : current.filter((entry) => entry !== of),
        ),
      onSaved: (
        title: string,
        clientIds: string[],
        outcomes: RuntimeConfigDispatchRecord[],
      ) => {
        finish(of);
        setResult({
          clientIds,
          outcomes,
          savedAt: Date.now(),
          title,
        });
      },
      onServers: chooseServers,
      serversReady: () => {
        const problem = expression.trim()
          ? (parseSearchExpression(expression).error ?? null)
          : "Choose at least one server";
        setServersProblem(problem);
        return problem === null;
      },
    };
  }

  function step(of: ChangeKind) {
    const props = stepProps(of);
    switch (of) {
      case "preset":
        return (
          <PresetStep {...props} key={startPreset} startWith={startPreset} />
        );
      case "traffic":
        return (
          <TrafficManyForm
            expression={props.expression}
            onDraft={props.onDraft}
            servers={props.clientIds.length}
            serversReady={props.serversReady}
          />
        );
      case "template":
        return <TemplateStep {...props} />;
      case "text":
        return (
          <TextStep
            {...props}
            onText={(text) => setChange((current) => ({ ...current, text }))}
            text={change.text}
          />
        );
      default:
        return (
          <SettingsStep
            {...props}
            edits={change.edits}
            onEdits={(edits) => setChange((current) => ({ ...current, edits }))}
          />
        );
    }
  }

  return (
    <>
      {result && (
        <ApplyResult
          actions={
            <Button onClick={() => setResult(null)}>
              Change something else
            </Button>
          }
          onChange={(next) => setResult({ ...result, ...next })}
          change={result}
          title={result.title}
        />
      )}
      <div className={result ? undefined : "cfgFlow"} hidden={result !== null}>
        <div className="cfgFlowColumns">
          <section aria-label="What to change" className="cfgFlowWhat">
            <Segmented
              label="What to change"
              onChange={(next) =>
                setTab(next === "settings" ? null : next, { replace: true })
              }
              options={KINDS}
              value={kind}
            />
            <p className="cfgWhere">{GUIDE[kind]}</p>
            {opened.map((of) => (
              <FootProvider
                key={of}
                value={of === kind && !result ? foot : null}
              >
                <div
                  className={of === kind ? "cfgStep" : undefined}
                  hidden={of !== kind}
                >
                  {step(of)}
                </div>
              </FootProvider>
            ))}
          </section>
          <section aria-label="Where to change it" className="cfgFlowWhere">
            <ServerPicker
              error={serversProblem}
              onChange={chooseServers}
              value={expression}
            />
            {scope.active && (
              <FilterChoice matches={matching} onChoose={chooseServers} />
            )}
            {matching && <WhatHappens clientIds={matching} kind={kind} />}
          </section>
        </div>
        <footer className="cfgBar" ref={setFoot} />
      </div>
    </>
  );
}

/** The servers a choice matches now, or null while that cannot be told. */
function useMatchingServers(expression: string): readonly string[] | null {
  const { agents } = useConsole();
  const rules = useVpsRuleSearchContext();
  return useMemo(
    () =>
      !expression.trim() ||
      parseSearchExpression(expression).error ||
      vpsRuleSearchUnavailable(expression, rules)
        ? null
        : agentsMatchingExpression(agents, expression, rules).map(
            (agent) => agent.id,
          ),
    [agents, expression, rules],
  );
}

function FilterChoice({
  matches,
  onChoose,
}: {
  matches: readonly string[] | null;
  onChoose: (next: string) => void;
}) {
  const { scope } = useConsole();
  const ids = new Set(scope.agents.map((server) => server.id));
  const outside = matches?.filter((id) => !ids.has(id)).length ?? 0;
  if (!outside && matches?.length === ids.size) return null;
  return (
    <div className="stack" data-gap="sm">
      {outside > 0 && (
        <p className="cfgWhere">
          {serverCount(outside)} outside the current fleet filter.
        </p>
      )}
      {ids.size > 0 && (
        <div>
          <Button
            size="sm"
            onClick={() => onChoose(exactServerExpression([...ids]))}
          >
            Use {serverCount(ids.size)} in the fleet filter
          </Button>
        </div>
      )}
    </div>
  );
}

function WhatHappens({
  clientIds,
  kind,
}: {
  clientIds: readonly string[];
  kind: ChangeKind;
}) {
  const { byId } = useServers();
  const states = clientIds.map((id) => byId.get(id)?.status);
  const paused = states.filter(
    (status) => status === "suspended" || status === "revoked",
  ).length;
  const waiting = states.filter(
    (status) =>
      status !== "online" && status !== "suspended" && status !== "revoked",
  ).length;
  if (!clientIds.length)
    return <p className="cfgWhere">No server matches this choice.</p>;
  const sentences = [
    kind !== "traffic" &&
      waiting > 0 &&
      `${serverCount(waiting)} will get the settings on connection.`,
    kind !== "traffic" &&
      paused > 0 &&
      `${serverCount(paused)} cannot receive settings while access is suspended or revoked.`,
    "The review fixes the server list. Servers added later stay unchanged.",
  ];
  return <p className="cfgWhere">{sentences.filter(Boolean).join(" ")}</p>;
}
