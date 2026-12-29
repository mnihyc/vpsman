import { useMemo, useState } from "react";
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
import { applyBaseline, serverIsConnected } from "./syncState";
import { TrafficManyForm } from "./TrafficManyForm";
import type { SavedChange } from "./useApplyProgress";

const KINDS: ReadonlyArray<{ label: string; value: ChangeKind }> = [
  { label: "Agent settings", value: "settings" },
  { label: "Preset", value: "preset" },
  { label: "Traffic & billing", value: "traffic" },
  { label: "Template", value: "template" },
  { label: "Text", value: "text" },
];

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
  const { dashboard } = useConsole();
  const { route, setTab } = useNavigation();
  const { kind, presetId } = startOf(route.tab);
  const [expression, setExpression] = useState(rememberedChangeServers);
  const [serversProblem, setServersProblem] = useState<string | null>(null);
  const [result, setResult] = useState<
    (SavedChange & { title: string }) | null
  >(null);
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [drafts, setDrafts] = useState<readonly ChangeKind[]>([]);
  // A kind that has been opened keeps its draft while another one is in view.
  const [opened, setOpened] = useState<readonly ChangeKind[]>([kind]);
  if (!result && !opened.includes(kind)) setOpened([...opened, kind]);
  const [startPreset, setStartPreset] = useState(presetId);
  if (presetId && presetId !== startPreset) setStartPreset(presetId);
  const matching = useMatchingServers(expression);

  useUnsavedGuard(
    drafts.length > 0,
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
          baseline: applyBaseline(dashboard.runtimeConfigApplyStates),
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
        return <PresetStep {...props} key={startPreset} startWith={startPreset} />;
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
        return <TextStep {...props} />;
      default:
        return <SettingsStep {...props} />;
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
            {opened.map((of) => (
              <FootProvider key={of} value={of === kind && !result ? foot : null}>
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

function WhatHappens({
  clientIds,
  kind,
}: {
  clientIds: readonly string[];
  kind: ChangeKind;
}) {
  const { byId } = useServers();
  const waiting = clientIds.filter(
    (id) => !serverIsConnected(byId.get(id)?.status),
  ).length;
  const sentences =
    clientIds.length === 0
      ? ["No server matches this choice."]
      : [
          kind === "traffic" &&
            "This is kept on the control plane. Nothing is sent to the servers.",
          kind !== "traffic" &&
            waiting > 0 &&
            (clientIds.length === 1
              ? "It is not connected and gets the change when it connects."
              : `${waiting} of them ${waiting === 1 ? "is not connected and gets the change when it connects" : "are not connected and get the change when they connect"}.`),
          "Servers you add later do not get this change.",
        ];
  return <p className="cfgWhere">{sentences.filter(Boolean).join(" ")}</p>;
}
