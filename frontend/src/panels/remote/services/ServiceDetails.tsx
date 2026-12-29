import { useCallback } from "react";
import type { OutputView } from "../../../components/OutputViewer";
import { useConsole } from "../../../console/ConsoleContext";
import type {
  HostServiceAction,
  HostServiceCapabilityRecord,
  HostServiceLogSnapshot,
  HostServiceRecord,
} from "../../../types";
import { Button } from "../../../ui/controls";
import { Facts, Status, Time } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import type { ServerAccess } from "../access";
import { HostCommands } from "../HostCommands";
import { LogPanel } from "../logs/LogPanel";
import { runServerJob } from "../serverJob";
import { saveTextFile } from "../text";
import {
  bootText,
  providerName,
  SERVICE_LOG_LINES,
  serviceActionAllowed,
  serviceActionLabel,
  serviceActions,
  serviceFailureText,
  serviceCommands,
  serviceReason,
  serviceStateLook,
  serviceTitle,
} from "./serviceModel";

const LOG_SIZES = SERVICE_LOG_LINES.map((lines) => ({
  label: `Last ${lines.toLocaleString("en-US")} lines`,
  value: lines,
}));

/** One service: what it is doing, what can be done about it, and its log. */
export function ServiceDetails({
  access,
  capability,
  clientId,
  observedAt,
  onAction,
  running,
  service,
}: {
  access: ServerAccess;
  capability: HostServiceCapabilityRecord | null;
  clientId: string;
  observedAt: string | null;
  onAction: (service: HostServiceRecord, action: HostServiceAction) => void;
  /** Something is being changed right now. */
  running: boolean;
  service: HostServiceRecord;
}) {
  const { dashboard } = useConsole();
  const { createJob, downloadJobOutputStream, loadJobTargets } = dashboard;
  const look = serviceStateLook(service);
  const reason = serviceReason(service);
  const provider = capability?.provider ?? null;
  const { name } = service;
  const title = serviceTitle(name);

  const loadLog = useCallback(
    async (lines: number, signal: AbortSignal): Promise<OutputView[]> => {
      if (!provider) return [];
      const { job } = await runServerJob(
        { createJob, loadJobTargets },
        {
          clientId,
          confirmed: false,
          maxTimeoutSecs: 45,
          operation: {
            type: "service_logs",
            provider,
            service: name,
            max_lines: lines,
          },
          privilegeMaterial: null,
        },
        { signal },
      );
      const blob = await downloadJobOutputStream(
        job.job_id,
        clientId,
        "stdout",
      );
      const snapshot = JSON.parse(await blob.text()) as HostServiceLogSnapshot;
      if (
        snapshot.type !== "service_logs" ||
        snapshot.service !== name ||
        snapshot.provider !== provider ||
        !Array.isArray(snapshot.lines) ||
        snapshot.lines.some((line) => typeof line !== "string")
      ) {
        throw new Error("The server sent something that is not this log.");
      }
      const text = snapshot.lines.join("\n");
      return [
        {
          id: "log",
          label: `${snapshot.lines.length.toLocaleString("en-US")} lines`,
          note: snapshot.truncated ? "Older lines are left out." : null,
          onDownload: async () => saveTextFile(text, `${title}.log`),
          text,
        },
      ];
    },
    [
      clientId,
      createJob,
      downloadJobOutputStream,
      loadJobTargets,
      name,
      provider,
      title,
    ],
  );

  return (
    <div className="remDetails">
      <div className="btnRow">
        {serviceActions(service)
          .filter((action) => serviceActionAllowed(capability, action))
          .map((action) => (
            <Button
              disabled={running}
              disabledReason={access.blocked}
              key={action}
              onClick={() => onAction(service, action)}
              variant={action === "stop" ? "quiet-danger" : "default"}
            >
              {serviceActionLabel(action)}
            </Button>
          ))}
      </div>
      <Facts
        items={[
          {
            label: "State",
            value: (
              <Status pulse={look.active} tone={look.tone}>
                {look.label}
              </Status>
            ),
          },
          Boolean(reason) && { label: "Reason", value: reason },
          { label: "Starts at boot", value: bootText(service) },
          Boolean(service.description) && {
            label: "Description",
            value: service.description,
          },
        ]}
      />
      <HostCommands
        clientId={clientId}
        label="Service commands"
        choices={serviceCommands(service, capability)}
      />
      <Disclosure label="Technical details">
        <Facts
          items={[
            { label: "Unit", value: <code>{service.name}</code> },
            {
              label: "Reported state",
              value: `${service.active_state}, ${service.sub_state}`,
            },
            { label: "Reported start", value: service.enabled_state },
            { label: "Definition", value: service.load_state },
            {
              label: "Service manager",
              value: [providerName(provider), capability?.provider_version]
                .filter(Boolean)
                .join(" "),
            },
            { label: "Reported", value: <Time value={observedAt} /> },
          ]}
        />
      </Disclosure>
      <LogPanel
        automatic
        blocked={
          access.blocked ??
          (capability?.can_read_logs
            ? null
            : "The service manager of this server keeps no log the console can read")
        }
        clientId={clientId}
        describe={serviceFailureText}
        emptyText="This service has not logged anything"
        label={`Log of ${title}`}
        load={loadLog}
        customLinesMax={2000}
        sizes={LOG_SIZES}
      />
    </div>
  );
}
