import { useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useServers } from "../../console/navigation";
import type {
  ConfigurationBehavior,
  ConfigurationSourceView,
} from "../../types";
import { Button } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ListRow } from "../../ui/page";
import { NO_CHANGE, useMayChange } from "./mayChange";
import { PresetChangeReview } from "./PresetChangeReview";
import {
  behaviorDetail,
  behaviorLabel,
  BEHAVIORS,
} from "./presetDefinitions";
import { PresetPicker } from "./PresetPicker";
import { serverIsConnected, unsentServers } from "./syncState";
import { usePresetChange } from "./usePresetChange";

/** Which preset one server uses for each behavior, with a way to change it. */
export function ServerPresets({
  clientId,
  onChanged,
  sources,
}: {
  clientId: string;
  onChanged: () => void;
  sources: readonly ConfigurationSourceView[];
}) {
  const { dashboard } = useConsole();
  const { byId, name } = useServers();
  const mayChange = useMayChange();
  const [editing, setEditing] = useState<ConfigurationBehavior | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [notSent, setNotSent] = useState<string | null>(null);
  const flow = usePresetChange((response) => {
    setEditing(null);
    const [unsent] = unsentServers(response.sync, [clientId]);
    setNotSent(unsent?.reason ?? null);
    toast(
      unsent
        ? {
            detail: unsent.reason,
            title: "Preset changed, but not sent",
            tone: "warn",
          }
        : {
            detail: serverIsConnected(byId.get(clientId)?.status)
              ? "The settings are being sent to the server."
              : "The settings are sent when the server reconnects.",
            title: "Preset changed",
          },
    );
    onChanged();
  });
  const byBehavior = new Map(
    sources.map((source) => [source.behavior, source]),
  );

  function edit(behavior: ConfigurationBehavior) {
    const source = byBehavior.get(behavior);
    flow.reset();
    setChoice(
      source?.selection_origin === "explicit_override"
        ? source.effective_preset_id
        : null,
    );
    setEditing(behavior);
    void dashboard.loadConfigurationPresets();
  }

  return (
    <>
      {notSent && (
        <Notice
          onDismiss={() => setNotSent(null)}
          title="The preset is saved, but could not be sent"
          tone="warn"
        >
          {notSent}
        </Notice>
      )}
      <div className="listRows">
        {BEHAVIORS.map((behavior) => {
          const source = byBehavior.get(behavior);
          const own = source?.selection_origin === "explicit_override";
          return (
            <ListRow
              detail={behaviorDetail(behavior)}
              key={behavior}
              meta={
                source && (
                  <span className="cfgPresetName">
                    <RouteLink
                      item={source.effective_preset_id}
                      subpage="sources"
                      view="Config"
                    >
                      {source.effective_preset_name}
                    </RouteLink>
                    <span className="muted">
                      {own ? "Set for this server" : "Default"}
                    </span>
                  </span>
                )
              }
              title={behaviorLabel(behavior)}
              trailing={
                <Button
                  aria-label={`Change preset: ${behaviorLabel(behavior)}`}
                  disabledReason={
                    !mayChange
                      ? NO_CHANGE
                      : source
                        ? null
                        : "The preset in use is not loaded yet"
                  }
                  onClick={() => edit(behavior)}
                  size="sm"
                >
                  Change
                </Button>
              }
            />
          );
        })}
      </div>
      <Sheet
        description={editing ? behaviorDetail(editing) : undefined}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              busy={flow.reviewing}
              onClick={() =>
                editing &&
                void flow.open({
                  behavior: editing,
                  clientIds: [clientId],
                  presetId: choice,
                })
              }
              variant="primary"
            >
              Review change
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => setEditing(null)}
        open={editing !== null}
        title={
          editing ? `${behaviorLabel(editing)} on ${name(clientId)}` : "Preset"
        }
      >
        {editing && (
          <>
            {flow.reviewError && <Notice tone="bad">{flow.reviewError}</Notice>}
            <PresetPicker
              behavior={editing}
              loading={dashboard.configurationPresetsLoading}
              onChange={(next) => {
                flow.reset();
                setChoice(next);
              }}
              presets={dashboard.configurationPresets}
              value={choice}
            />
          </>
        )}
      </Sheet>
      <PresetChangeReview flow={flow} />
    </>
  );
}
