import { Ellipsis, FileText, RefreshCw, RotateCcw } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { NumberedTextarea } from "../../components/NumberedTextarea";
import {
  RouteLink,
  useServers,
  useUnsavedGuard,
} from "../../console/navigation";
import {
  Button,
  Checkbox,
  IconButton,
  Menu,
  SearchInput,
  Segmented,
} from "../../ui/controls";
import { CodeBlock, Empty, LoadingRows, Notice } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { Section } from "../../ui/page";
import {
  AGENT_SETTING_GROUPS,
  filterAgentSettings,
  settingName,
  type AgentSetting,
} from "./agentSettings";
import { ChangeBar, wrongValues } from "./ChangeBar";
import {
  CompareWithServer,
  ComparisonWaits,
  useComparison,
  useComparisonWaits,
  type ComparisonFlow,
} from "./CompareWithServer";
import { hasAtPath, splitPath } from "./jsonPaths";
import { NO_CHANGE, useMayChange } from "./mayChange";
import { ServerPresets } from "./ServerPresets";
import { ServerSettingsReview } from "./ServerSettingsReview";
import { ServerSync, useServerSources } from "./ServerSync";
import { SettingRow } from "./SettingRow";
import { formatSettingValue } from "./settingValues";
import {
  setForServer,
  useServerSettings,
  type ServerSettings,
} from "./useServerSettings";
import "../../ui/pages/config.css";

/**
 * What one server runs and what is set for it. The server's page and the
 * Configuration area show this same component.
 */
export function ServerConfiguration({ clientId }: { clientId: string }) {
  return <ServerConfigurationView clientId={clientId} key={clientId} />;
}

function ServerConfigurationView({ clientId }: { clientId: string }) {
  const { name } = useServers();
  const mayChange = useMayChange();
  const { error: sourcesError, reload, sources } = useServerSources(clientId);
  // What was just saved is on its way, and the state of the server says so.
  const settings = useServerSettings(clientId, reload);
  const comparison = useComparison(clientId);
  const [query, setQuery] = useState("");
  const [onlyOwn, setOnlyOwn] = useState(false);
  const [mode, setMode] = useState<"form" | "text">("form");
  const [showAll, setShowAll] = useState(false);
  const { draft, workspace } = settings;
  const server = name(clientId);
  useUnsavedGuard(
    settings.changed,
    `Your changes to ${server} have not been saved.`,
  );

  // A document that cannot be read has no form until it is repaired.
  const textMode = mode === "text" || Boolean(draft?.textError);
  const own = setForServer(settings.settings, draft);
  const visible = useMemo(() => {
    const found = filterAgentSettings(settings.settings, query);
    return onlyOwn
      ? found.filter((spec) => own.includes(spec) || settings.edited.has(spec.key))
      : found;
  }, [onlyOwn, own, query, settings.edited, settings.settings]);

  if (!workspace || !draft) {
    return settings.loadError ? (
      <Empty
        actions={
          <Button onClick={() => void settings.refresh()} variant="primary">
            Try again
          </Button>
        }
        title={`The settings of ${server} cannot be loaded`}
      >
        {settings.loadError}
      </Empty>
    ) : (
      <LoadingRows label="Loading settings" rows={10} />
    );
  }

  return (
    <div className="cfgServer cfgWhole">
      <ServerSync
        clientId={clientId}
        onSent={reload}
        settings={settings}
        sources={sources}
        unreadable={sourcesError !== null}
      />
      <Messages
        comparison={comparison}
        onReloadSources={reload}
        settings={settings}
        sourcesError={sourcesError}
      />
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
              label={`Only set for this server (${own.length})`}
              onChange={setOnlyOwn}
            />
          </>
        )}
        <span className="toolbarSpacer" />
        <Segmented
          label="Edit as"
          onChange={(next) => setMode(next)}
          options={[
            {
              disabled: Boolean(draft.textError),
              label: "Form",
              value: "form",
            },
            { label: "Text", value: "text" },
          ]}
          value={textMode ? "text" : "form"}
        />
        <CompareWithServer flow={comparison} wanted={workspace.desired} />
        <Menu
          items={[
            {
              icon: FileText,
              label: "Show the full configuration",
              onSelect: () => setShowAll(true),
            },
            {
              disabledReason: !mayChange
                ? NO_CHANGE
                : workspace.saved_override.exists
                  ? null
                  : "Nothing is set for this server",
              icon: RotateCcw,
              label: "Remove all changes",
              onSelect: settings.removeAll,
              separatorBefore: true,
              tone: "danger",
            },
            {
              icon: RefreshCw,
              label: "Load again",
              onSelect: () => void settings.refresh(),
            },
          ]}
          label="More"
          trigger={<IconButton icon={Ellipsis} label="More" variant="default" />}
        />
      </div>
      {textMode ? (
        <SavedText settings={settings} />
      ) : (
        <SettingGroups settings={settings} visible={visible} />
      )}
      {!textMode && !query && !onlyOwn && (
        <Section
          description="How the agent does things. Presets are shared, so a change to one reaches every server that uses it."
          title="Presets"
        >
          <ServerPresets
            clientId={clientId}
            onChanged={() => {
              reload();
              void settings.refresh();
            }}
            sources={sources}
          />
        </Section>
      )}
      <ServerChangeBar settings={settings} />
      <ServerSettingsReview clientId={clientId} settings={settings} />
      <Dialog
        onClose={() => setShowAll(false)}
        open={showAll}
        size="xl"
        title={`Everything ${server} should run`}
      >
        <CodeBlock>{workspace.desired_toml}</CodeBlock>
      </Dialog>
    </div>
  );
}

function Messages({
  comparison,
  onReloadSources,
  settings,
  sourcesError,
}: {
  comparison: ComparisonFlow;
  onReloadSources: () => void;
  settings: ServerSettings;
  sourcesError: string | null;
}) {
  const waits = useComparisonWaits(comparison);
  const mayChange = useMayChange();
  const { ignored } = settings;
  const several = ignored.length > 1;
  const messages = [
    !mayChange && (
      <Notice key="look" tone="info">
        {NO_CHANGE}. You can look at everything.
      </Notice>
    ),
    settings.loadError && (
      <Notice
        action={
          <Button onClick={() => void settings.refresh()} size="sm">
            Try again
          </Button>
        }
        key="load"
        title="Could not refresh. You see the last known settings."
        tone="warn"
      >
        {settings.loadError}
      </Notice>
    ),
    sourcesError && (
      <Notice
        action={
          <Button onClick={onReloadSources} size="sm">
            Try again
          </Button>
        }
        key="sources"
        title="The state and the presets of this server cannot be loaded"
        tone="warn"
      >
        {sourcesError}
      </Notice>
    ),
    ignored.length > 0 && (
      <Notice
        key="ignored"
        title={
          several
            ? `${ignored.length} saved values have no effect`
            : "One saved value has no effect"
        }
        tone="info"
      >
        {ignored.map(settingName).join(", ")}: the tunnels of this server decide{" "}
        {several ? "them" : "it"} now. The next change you save here removes{" "}
        {several ? "them" : "it"}.
      </Notice>
    ),
    waits && <ComparisonWaits flow={comparison} key="comparison" />,
  ].filter(Boolean);
  return messages.length > 0 ? (
    <div className="cfgMessages">{messages}</div>
  ) : null;
}

/* The settings -------------------------------------------------------------------- */

function SettingGroups({
  settings,
  visible,
}: {
  settings: ServerSettings;
  visible: readonly AgentSetting[];
}) {
  if (visible.length === 0) {
    return (
      <Empty compact title="No matching settings">
        Try another word, or show all settings.
      </Empty>
    );
  }
  return (
    <>
      {AGENT_SETTING_GROUPS.map((group) => {
        const rows = visible.filter((spec) => spec.group === group.id);
        return rows.length === 0 ? null : (
          <Section key={group.id} title={group.title}>
            <div className="cfgRows">
              {rows.map((spec) => (
                <ServerSettingRow
                  key={spec.key}
                  settings={settings}
                  spec={spec}
                />
              ))}
            </div>
          </Section>
        );
      })}
    </>
  );
}

function ServerSettingRow({
  settings,
  spec,
}: {
  settings: ServerSettings;
  spec: AgentSetting;
}) {
  const { draft, workspace } = settings;
  const mayChange = useMayChange();
  const path = splitPath(spec.key);
  const own = Boolean(draft && !draft.removeAll && hasAtPath(draft.values, path));
  const edited = settings.edited.has(spec.key);
  const origin = settings.provenance.get(spec.key);
  const locked = origin?.locked ?? false;
  const savedValue = path.reduce<unknown>(
    (value, part) =>
      value && typeof value === "object"
        ? (value as Record<string, unknown>)[part]
        : undefined,
    workspace?.desired,
  );
  return (
    <SettingRow
      error={settings.problems[spec.key]}
      locked={
        locked ? (
          <span>
            Needed by its <RouteLink view="Network">tunnels</RouteLink>
          </span>
        ) : undefined
      }
      onChange={(value) => settings.setValue(spec.key, value)}
      onUndo={edited ? () => settings.undo(spec.key) : undefined}
      onUseDefault={
        own && mayChange ? () => settings.useDefault(spec.key) : undefined
      }
      origin={own ? "Set for this server" : undefined}
      readOnly={!mayChange}
      spec={spec}
      value={settings.wantedValue(spec.key)}
      was={
        edited ? formatSettingValue(spec, savedValue as never) : undefined
      }
    />
  );
}

/* The saved document as text -------------------------------------------------------- */

function SavedText({ settings }: { settings: ServerSettings }) {
  const { draft, workspace } = settings;
  const mayChange = useMayChange();
  if (!draft || !workspace) return null;
  const lines = draft.text.split("\n").length;
  return (
    <Section
      description="Only what differs from presets and defaults. When you save, the control plane writes the text anew: comments and the order of lines are not kept."
      title="Saved for this server"
    >
      <NumberedTextarea
        aria-invalid={draft.textError ? true : undefined}
        aria-label="Settings as text"
        onChange={(event) => settings.setText(event.target.value)}
        placeholder={
          mayChange
            ? "telemetry_interval_secs = 30\n\n[network]\nlatency_down_windows = 5"
            : "Nothing is set for this server"
        }
        readOnly={!mayChange}
        rows={Math.min(30, Math.max(10, lines + 2))}
        spellCheck={false}
        value={draft.text}
      />
      {draft.textError && (
        <p className="fieldError" role="alert">
          {draft.textError}
        </p>
      )}
    </Section>
  );
}

/* Saving -------------------------------------------------------------------------------- */

function ServerChangeBar({ settings }: { settings: ServerSettings }) {
  const { draft, edited, problems } = settings;
  return (
    <ChangeBar
      disabledReason={
        draft?.textError
          ? "Correct the text first"
          : wrongValues(Object.keys(problems).length)
      }
      message={
        draft?.removeAll
          ? "Everything set for this server will be removed"
          : edited.size === 0
            ? "The text changed"
            : edited.size === 1
              ? "1 change"
              : `${edited.size} changes`
      }
      notice={outcomeOf(settings)}
      onDiscard={settings.discard}
      onReview={settings.openReview}
      open={settings.changed}
      reviewing={settings.reviewing}
    />
  );
}

/** What came of the last review or save, or null when there is nothing to say. */
function outcomeOf(settings: ServerSettings): ReactNode {
  if (settings.newer) {
    return (
      <Notice
        action={
          <Button onClick={settings.discard} size="sm">
            Discard mine and load it
          </Button>
        }
        title="Somebody else changed these settings"
        tone="warn"
      >
        Your changes are based on an older version and cannot be saved as they
        are.
      </Notice>
    );
  }
  if (settings.reviewError) {
    return (
      <Notice title="The change cannot be reviewed" tone="bad">
        {settings.reviewError}
      </Notice>
    );
  }
  return settings.notSent ? (
    <Notice title="The settings are saved, but could not be sent" tone="warn">
      {settings.notSent}
    </Notice>
  ) : null;
}
