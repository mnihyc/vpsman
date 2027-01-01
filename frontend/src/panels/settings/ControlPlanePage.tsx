import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { NumberedTextarea } from "../../components/NumberedTextarea";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useUnsavedGuard } from "../../console/navigation";
import { useListMemory } from "../../listMemory";
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  SearchInput,
  Segmented,
} from "../../ui/controls";
import { DeploymentSheet } from "./DeploymentSheet";
import { activation, changedAtStartup } from "./deployment";
import { CopyValue, Empty, LoadingRows, Notice } from "../../ui/display";
import { PageActions, PageSummary, Section } from "../../ui/page";
import { ChangeBar, wrongValues } from "../config/ChangeBar";
import { hasAtPath, jsonEqual, splitPath } from "../config/jsonPaths";
import { SettingRow } from "../config/SettingRow";
import { formatSettingValue, settingMatches } from "../config/settingValues";
import {
  ControlPlaneReviewDialog,
  settingNames,
} from "./ControlPlaneReviewDialog";
import {
  CONTROL_PLANE_GROUPS,
  CONTROL_PLANE_SETTINGS,
  serviceNames,
  unknownControlPlaneKeys,
  UNUSED_KEY,
  type ControlPlaneSetting,
} from "./controlPlaneSettings";
import {
  restartsFor,
  useControlPlaneDraft,
  type ControlPlaneDraft,
} from "./useControlPlaneDraft";

/** The control plane's own settings. Only admins may read them. */
export function ControlPlanePage() {
  const { permissions } = useConsole();
  return permissions.admin ? (
    <ControlPlaneSettings />
  ) : (
    <Empty title="Only admins can see the control plane settings">
      Ask an admin if a limit is in your way.
    </Empty>
  );
}

function ControlPlaneSettings() {
  const { dashboard } = useConsole();
  const { route, setTab } = useNavigation();
  const {
    loadSuiteConfig,
    suiteConfig: config,
    suiteConfigError: loadError,
    suiteConfigLoading: loading,
  } = dashboard;
  const draft = useControlPlaneDraft();
  const [query, setQuery] = useListMemory("control-plane:search", "");
  const [onlyOwn, setOnlyOwn] = useListMemory("control-plane:own", false);
  const [asText, setAsText] = useListMemory("stays:control-plane-text", false);
  useUnsavedGuard(
    draft.changed,
    "Your changes to the control plane have not been saved.",
    // Links to a single setting stay on this page.
    (next) => next.subpage === "suite_config",
  );

  // A text that cannot be read has no form until it is repaired.
  const textMode = asText || draft.textProblem !== null;
  const own = useMemo(
    () =>
      CONTROL_PLANE_SETTINGS.filter((spec) => differsFromDefault(spec, draft)),
    [draft],
  );
  const visible = (spec: ControlPlaneSetting, group: string) =>
    settingMatches(
      { ...spec, keywords: `${spec.keywords ?? ""} ${group}` },
      query,
    ) &&
    (!onlyOwn || own.includes(spec) || draft.edited.has(spec.key));

  const loaded = config !== null;
  useEffect(() => {
    if (!loaded || !route.tab) return;
    const row = document.querySelector<HTMLElement>(
      `[data-setting="${CSS.escape(route.tab)}"]`,
    );
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLElement>("input, select, textarea")?.focus({
      preventScroll: true,
    });
  }, [loaded, route.tab]);

  const again = (
    <Button busy={loading} onClick={() => void loadSuiteConfig()} size="sm">
      Try again
    </Button>
  );
  if (!config) {
    return loadError ? (
      <div className="pageNotice">
        <Notice
          action={again}
          title="The settings of the control plane cannot be read"
          tone="bad"
        >
          {loadError} If the file is damaged, it has to be repaired on the host
          of the control plane.
        </Notice>
      </div>
    ) : (
      <LoadingRows
        label="Loading the settings of the control plane"
        rows={10}
      />
    );
  }

  const groups = CONTROL_PLANE_GROUPS.map((group) => ({
    ...group,
    settings: group.settings.filter((spec) => visible(spec, group.title)),
  })).filter((group) => group.settings.length > 0);
  return (
    <div className="cfgWhole">
      <PageSummary>
        {config.exists
          ? config.path
          : `${config.path} does not exist yet. Saving creates it`}
      </PageSummary>
      <PageActions>
        <Button onClick={() => setTab("deployment")}>Deployment</Button>
      </PageActions>
      {route.tab === "deployment" && (
        <DeploymentSheet config={config} draft={draft} />
      )}
      <Messages draft={draft} loadError={loadError} retry={again} />
      <div className="toolbar cfgServerTools">
        {!textMode && (
          <>
            <div data-grow data-page-search>
              <SearchInput
                label="Find a setting"
                onChange={setQuery}
                value={query}
              />
            </div>
            <Checkbox
              checked={onlyOwn}
              label={`Only different from the default (${own.length})`}
              onChange={setOnlyOwn}
            />
          </>
        )}
        <span className="toolbarSpacer" />
        <Segmented
          label="Edit as"
          onChange={(next) => setAsText(next === "text")}
          options={[
            {
              disabled: draft.textProblem !== null,
              label: "Form",
              value: "form",
            },
            { label: "Text", value: "text" },
          ]}
          value={textMode ? "text" : "form"}
        />
        <IconButton
          busy={loading}
          icon={RefreshCw}
          label="Read the file again"
          onClick={() => void loadSuiteConfig()}
          variant="default"
        />
      </div>
      {textMode ? (
        <FileText draft={draft} />
      ) : groups.length === 0 ? (
        <Empty compact title="No matching settings">
          Try another word, or show all settings.
        </Empty>
      ) : (
        groups.map((group) => (
          <Section key={group.id} title={group.title}>
            <div className="cfgRows">
              {group.settings.map((spec) => (
                <ControlPlaneRow draft={draft} key={spec.key} spec={spec} />
              ))}
            </div>
          </Section>
        ))
      )}
      <ControlPlaneBar draft={draft} />
      <ControlPlaneReviewDialog draft={draft} />
    </div>
  );
}

function differsFromDefault(
  spec: ControlPlaneSetting,
  draft: ControlPlaneDraft,
): boolean {
  const path = splitPath(spec.key);
  return (
    hasAtPath(draft.values, path) &&
    !jsonEqual(draft.wantedValue(spec.key) ?? undefined, spec.defaultValue) &&
    // An empty text or list is the same as a missing one.
    !(spec.defaultValue === undefined && isEmpty(draft.wantedValue(spec.key)))
  );
}

function isEmpty(value: unknown): boolean {
  return value === "" || (Array.isArray(value) && value.length === 0);
}

/* What the operator has to know ------------------------------------------------------ */

function Messages({
  draft,
  loadError,
  retry,
}: {
  draft: ControlPlaneDraft;
  loadError: string | null;
  retry: ReactNode;
}) {
  const keys = allKeys(draft.values);
  const unknown = unknownControlPlaneKeys(keys);
  const { setTab } = useNavigation();
  const startup = draft.config ? changedAtStartup(draft.config) : [];
  const messages = [
    startup.length > 0 && !draft.saved && (
      <Notice
        key="activation"
        tone="warn"
        title="API startup settings have changed"
        action={
          <Button size="sm" onClick={() => setTab("deployment")}>
            Check deployment
          </Button>
        }
      >
        {settingNames(startup)}
      </Notice>
    ),
    loadError && (
      <Notice
        action={retry}
        key="load"
        title="Could not read the file again. You see the last known one."
        tone="warn"
      >
        {loadError}
      </Notice>
    ),
    keys.includes(UNUSED_KEY) && (
      <Notice
        action={
          <Button onClick={() => draft.useDefault(UNUSED_KEY)} size="sm">
            Remove it
          </Button>
        }
        key="unused"
        title="One line in the file has no effect any more"
        tone="info"
      >
        <span className="code cfgWrap">{UNUSED_KEY}</span>. Expired backups are
        deleted from the storage they were written to.
      </Notice>
    ),
    unknown.length > 0 && (
      <Notice
        key="unknown"
        title="The control plane does not know these names"
        tone="warn"
      >
        It will not save the file with them: {unknown.join(", ")}
      </Notice>
    ),
  ].filter(Boolean);
  return messages.length > 0 ? (
    <div className="cfgMessages">{messages}</div>
  ) : null;
}

function allKeys(values: ControlPlaneDraft["values"], prefix = ""): string[] {
  return Object.entries(values).flatMap(([key, value]) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? allKeys(value as ControlPlaneDraft["values"], `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

/* The settings ------------------------------------------------------------------------ */

function ControlPlaneRow({
  draft,
  spec,
}: {
  draft: ControlPlaneDraft;
  spec: ControlPlaneSetting;
}) {
  const edited = draft.edited.has(spec.key);
  const own = differsFromDefault(spec, draft);
  const environment = draft.config?.api_environment[spec.key];
  const restart = spec.restart
    ? `Takes effect after a restart of ${serviceNames(spec.restart)}.`
    : null;
  return (
    <SettingRow
      error={draft.problems[spec.key]}
      note={
        environment
          ? `The API uses ${environment} from its environment`
          : spec.environment
            ? `The bundled deployment uses ${spec.environment}`
            : undefined
      }
      onChange={(value) => draft.setValue(spec.key, value)}
      onUndo={edited ? () => draft.undo(spec.key) : undefined}
      onUseDefault={
        own && !spec.required ? () => draft.useDefault(spec.key) : undefined
      }
      origin={
        own && spec.defaultValue !== undefined
          ? `Default: ${formatSettingValue(spec, spec.defaultValue)}`
          : undefined
      }
      spec={{
        ...spec,
        help: [spec.help, restart].filter(Boolean).join(" ") || undefined,
      }}
      value={draft.wantedValue(spec.key)}
      was={
        edited
          ? formatSettingValue(spec, draft.savedValue(spec.key))
          : undefined
      }
    />
  );
}

function FileText({ draft }: { draft: ControlPlaneDraft }) {
  // The form marks the setting itself. Here its name has to say which one.
  const wrong = Object.entries(draft.problems)
    .map(([key, problem]) => `${settingNames([key])}: ${problem}`)
    .join(" ");
  return (
    <Section title="The whole file">
      <Field
        error={draft.textProblem ?? (wrong || null)}
        hint="Saved exactly as it is here, with comments. It holds the address of the database, which may contain a password."
        label="Settings as TOML"
      >
        <NumberedTextarea
          onChange={(event) => draft.setText(event.target.value)}
          rows={Math.min(40, Math.max(16, draft.text.split("\n").length + 1))}
          spellCheck={false}
          value={draft.text}
        />
      </Field>
    </Section>
  );
}

function ControlPlaneBar({ draft }: { draft: ControlPlaneDraft }) {
  const count = draft.edited.size;
  const plan = activation(
    draft.differences.map((item) => item.key),
    restartsFor(draft.differences, null),
    draft.config,
  );
  const restart = plan.compose;
  const what =
    count === 0
      ? "The text changed"
      : count === 1
        ? "1 change"
        : `${count} changes`;
  return (
    <ChangeBar
      disabledReason={
        draft.textProblem
          ? "Correct the text first"
          : draft.newer
            ? "Decide first what to do with the newer file"
            : wrongValues(Object.keys(draft.problems).length)
      }
      message={
        restart.size > 0
          ? `${what}, with a restart of ${serviceNames(restart.keys())}`
          : plan.api.length || plan.bundled.length
            ? `${what}, check environment overrides`
            : what
      }
      notice={outcomeOf(draft)}
      onDiscard={draft.discard}
      onReview={draft.openReview}
      open={draft.changed}
      reviewing={draft.reviewing}
    />
  );
}

/** What came of the last review or save, or null when there is nothing to say. */
function outcomeOf(draft: ControlPlaneDraft): ReactNode {
  const { saved } = draft;
  if (draft.newer) {
    const values = draft.edited.size > 0;
    return (
      <Notice
        action={
          <>
            <Button onClick={draft.discard} size="sm">
              Discard mine
            </Button>
            {values && (
              <Button onClick={draft.takeOver} size="sm">
                Put my changes into it
              </Button>
            )}
          </>
        }
        title="Somebody else changed the file"
        tone="warn"
      >
        Your changes were made on an older version, which would undo theirs.
        {draft.textProblem
          ? " Correct your text first. Then its values can be put into theirs."
          : !values
            ? " You changed only comments or line order. They cannot be put into theirs, so copy what you want to keep."
            : draft.dropsText() &&
              " Only values are put into theirs. Your comments and line order are dropped."}
      </Notice>
    );
  }
  if (draft.reviewError) {
    return (
      <Notice title="The change cannot be reviewed" tone="bad">
        {draft.reviewError}
      </Notice>
    );
  }
  if (!saved || draft.changed) return null;
  return <SavedResult draft={draft} />;
}

function SavedResult({ draft }: { draft: ControlPlaneDraft }) {
  const { setTab } = useNavigation();
  const saved = draft.saved!;
  const outstanding = new Map(saved.restart);
  if (draft.config) {
    const api = changedAtStartup(draft.config);
    if (!api.length) outstanding.delete("API");
    else outstanding.set("API", api);
  }
  const plan = activation(saved.changedKeys, outstanding, draft.config);
  const restart = plan.compose.size > 0;
  const overridden = plan.api.length > 0 || plan.bundled.length > 0;
  return (
    <Notice
      onDismiss={draft.dismissSaved}
      title={
        restart
          ? `Saved. Restart ${serviceNames(plan.compose.keys())} to use the new values`
          : overridden
            ? "Saved. Check environment overrides"
            : "Saved"
      }
      action={
        <>
          <Button size="sm" onClick={() => setTab("deployment")}>
            Check deployment
          </Button>
        </>
      }
      tone={restart || overridden || saved.auditIncomplete ? "warn" : "ok"}
    >
      {plan.command && (
        <span className="setRestart">
          In the Compose directory{" "}
          <CopyValue label="restart command" value={plan.command} />
        </span>
      )}
      {overridden && "An environment setting can take priority over the file. "}
      {saved.auditIncomplete && "The entry in Activity could not be completed."}
    </Notice>
  );
}
