import { useEffect, useState } from "react";
import { buildGroups, buildSummary } from "../../agentUpdates/agentBuilds";
import { FRONTEND_BUILD_NUMBER, RELEASE_TAG } from "../../buildInfo";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import type { SuiteConfigResponse } from "../../types";
import { Button, Field, Segmented, TextInput } from "../../ui/controls";
import { CodeBlock, Facts, Notice, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { hasPermission } from "../access/permissions";
import {
  activation,
  changedAtStartup,
  consoleBuild,
  deploymentCheck,
  updateCommand,
  type ConsoleBuild,
} from "./deployment";
import { controlPlaneSetting, serviceNames } from "./controlPlaneSettings";
import { restartsFor, type ControlPlaneDraft } from "./useControlPlaneDraft";

const tab: ConsoleBuild = {
  build_number: FRONTEND_BUILD_NUMBER,
  release_tag: RELEASE_TAG || null,
};

function label(build: ConsoleBuild) {
  return `${build.release_tag ?? "Untagged"} · build ${build.build_number}`;
}
function names(keys: string[]) {
  return keys.map((key) => controlPlaneSetting(key)?.name ?? key).join(", ");
}

/** A same-origin static file describes the console a fresh browser would get.
 * The current tab may be holding an older bundle. A missing file on an older
 * deployment is an unknown version, never evidence of a match. */
function useServedBuild() {
  const [served, setServed] = useState<ConsoleBuild | null | undefined>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setServed(undefined);
    void fetch("/build-info.json", {
      cache: "no-store",
      credentials: "omit",
      signal: request.signal,
    })
      .then(async (response) =>
        response.ok ? consoleBuild(await response.json()) : null,
      )
      .catch(() => null)
      .then((build) => {
        if (!request.signal.aborted) setServed(build);
      });
    return () => request.abort();
  }, [attempt]);
  return { served, check: () => setAttempt((previous) => previous + 1) };
}

export function DeploymentSheet({
  config,
  draft,
}: {
  config: SuiteConfigResponse;
  draft: ControlPlaneDraft;
}) {
  const { dashboard, scope } = useConsole();
  const { setTab } = useNavigation();
  const { served, check } = useServedBuild();
  const api = config.api_build;
  const state = deploymentCheck(api, served ?? null, tab);
  const mayRead = hasPermission(dashboard.operator?.scopes ?? [], "fleet:read");
  const groups = mayRead ? buildGroups(scope.agents) : [];
  const checked = changedAtStartup(config);
  const keys = [...new Set([...(draft.saved?.changedKeys ?? []), ...checked])];
  const restart = new Map(
    restartsFor(
      keys.map((key) => ({ key })),
      config.validation,
    ),
  );
  // Only the API has direct startup evidence. Never infer activation by a
  // gateway or worker from the API's start time or the desired file alone.
  if (config.keys_changed_since_api_start) {
    if (checked.length) restart.set("API", checked);
    else restart.delete("API");
  }
  const plan = activation(keys, restart, config);
  const overrides = Object.entries(config.api_environment ?? {});
  return (
    <Sheet
      title="Deployment"
      size="lg"
      open
      onClose={() => setTab(null, { replace: true })}
      actions={
        <Button
          busy={dashboard.suiteConfigLoading || served === undefined}
          size="sm"
          onClick={() => {
            check();
            void dashboard.loadSuiteConfig();
          }}
        >
          Check again
        </Button>
      }
    >
      <div className="setDeployment">
        {dashboard.suiteConfigError && (
          <Notice tone="warn" title="Showing the last API report">
            {dashboard.suiteConfigError}
          </Notice>
        )}
        {draft.changed && (
          <Notice tone="info">
            You have unsaved edits. This view describes the saved file.
          </Notice>
        )}
        <section>
          <h3>Running and served versions</h3>
          <Facts
            items={[
              {
                label: "Control API",
                value: api
                  ? `${api.release_tag ?? api.version} · build ${api.build_number}`
                  : "Not reported",
              },
              Boolean(config.api_started_at) && {
                label: "API started",
                value: <Time value={config.api_started_at} />,
              },
              {
                label: "Served console",
                value:
                  served === undefined
                    ? "Checking"
                    : served
                      ? label(served)
                      : "Not reported by this bundle",
              },
              { label: "This tab", value: label(tab) },
              mayRead && {
                label: scope.active ? "Filtered agents" : "Agents",
                value: (
                  <div>
                    {buildSummary(groups) ?? "No known builds"} ·{" "}
                    <RouteLink view="Automation" subpage="agent_updates">
                      Agent updates
                    </RouteLink>
                  </div>
                ),
              },
            ]}
          />
          {state.drift && (
            <Notice tone="warn" title="Different release tags">
              The API and served console differ. Check the installed release on
              the deployment host.
            </Notice>
          )}
          {state.match && (
            <Status tone="ok">
              API and served console have the same release tag
            </Status>
          )}
          {state.oldTab && (
            <Notice
              tone="warn"
              title="This tab has an older or different console"
              action={
                <Button
                  size="sm"
                  disabledReason={
                    draft.changed
                      ? "Save or discard your draft before reloading."
                      : null
                  }
                  onClick={() => window.location.reload()}
                >
                  Reload tab
                </Button>
              }
            >
              Reload to use the served build.
            </Notice>
          )}
          <p className="muted">
            Compare release tags across components. Each component numbers its
            own builds. Agent updates are separate.
          </p>
        </section>
        <section>
          <h3>Apply saved settings</h3>
          {checked.length > 0 ? (
            <p>Changed since the API started · {names(checked)}</p>
          ) : (
            <p>
              {config.keys_changed_since_api_start
                ? "The saved startup settings of the API match this process, apart from overrides."
                : "This API does not report its startup settings."}
            </p>
          )}
          {overrides.length > 0 && (
            <Disclosure
              label="API environment overrides"
              summary={String(overrides.length)}
            >
              <Facts
                items={overrides.map(([key, variable]) => ({
                  label: controlPlaneSetting(key)?.name ?? key,
                  value: <span className="code">{variable}</span>,
                }))}
              />
            </Disclosure>
          )}
          {plan.custom.size > 0 && (
            <p>
              For a custom installation, check{" "}
              {serviceNames(plan.custom.keys())} with your service manager. An
              environment setting takes priority over the file.
            </p>
          )}
          {plan.command && (
            <>
              <p>
                For the versioned Compose bundle, run this from its directory
                after saving.{" "}
                {plan.compose.has("gateway") &&
                  "Restarting the gateway disconnects agents and interrupts terminals."}
              </p>
              <CodeBlock wrap copyLabel="Copy restart command">
                {plan.command}
              </CodeBlock>
            </>
          )}
          {plan.bundled.length > 0 && (
            <Notice tone="warn" title="Compose overrides">
              {plan.bundled.map((row) => row.variable).join(", ")} take priority
              in the bundled deployment. Adjust the deployment configuration and
              recreate affected containers to change their environment.
            </Notice>
          )}
          <p>
            Check the host for gateway and worker restarts.{" "}
            {mayRead && (
              <RouteLink view="System" subpage="overview">
                Inspect Health
              </RouteLink>
            )}
          </p>
        </section>
        <section>
          <h3>Versioned Compose bundle</h3>
          <p>
            In the deployment directory, check the installed server, console and
            CLI, running services and previous release.
          </p>
          <CodeBlock wrap copyLabel="Copy status command">
            ./update.sh status
          </CodeBlock>
          <ReleaseCommand />
        </section>
      </div>
    </Sheet>
  );
}

function ReleaseCommand() {
  const [choice, setChoice] = useState<"release" | "latest" | "rollback">(
    "release",
  );
  const [tag, setTag] = useState("");
  const command =
    choice === "rollback"
      ? "./update.sh rollback"
      : choice === "latest"
        ? "./update.sh latest"
        : updateCommand(tag);
  return (
    <Disclosure label="Prepare a release command">
      <div className="stack" data-gap="sm">
        <Segmented
          label="Release action"
          value={choice}
          onChange={setChoice}
          options={[
            { label: "Exact tag", value: "release" },
            { label: "Latest", value: "latest" },
            { label: "Roll back", value: "rollback" },
          ]}
        />
        {choice === "release" && (
          <Field
            label="Release tag"
            hint="Include the v prefix."
            error={
              tag.trim() && (!command || tag.trim() === "latest")
                ? "Enter a release tag such as v1.2.3."
                : undefined
            }
          >
            <TextInput
              autoComplete="off"
              spellCheck={false}
              value={tag}
              placeholder="v1.2.3"
              onChange={(event) => setTag(event.target.value)}
            />
          </Field>
        )}
        <p>
          {choice === "rollback"
            ? "Switch back to the previous server, console and CLI. Check database compatibility first."
            : choice === "latest"
              ? "This resolves the latest stable release when run. Use an exact tag for a repeatable upgrade."
              : "This updates the server, console and CLI together."}{" "}
          Review the deployment files and take an off-host backup before running
          it. Application services will stop during activation.
        </p>
        {command && !(choice === "release" && tag.trim() === "latest") && (
          <CodeBlock wrap copyLabel="Copy release command">
            {command}
          </CodeBlock>
        )}
      </div>
    </Disclosure>
  );
}
