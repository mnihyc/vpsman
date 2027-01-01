import { usePanelDisplaySettings } from "../../panelDisplay";
import { STAGE_LIMITS, type Stages } from "../../runRequest";
import type { AgentView } from "../../types";
import {
  Checkbox,
  DurationInput,
  Field,
  Segmented,
  Select,
} from "../../ui/controls";
import { formatVpsName } from "../../utils";
import { NumberField } from "./WhatFields";

type OrderProps = {
  onStagedChange: (staged: boolean) => void;
  onStagesChange: (stages: Stages) => void;
  /** The servers the job would be submitted for. */
  servers: readonly AgentView[];
  staged: boolean;
  stages: Stages;
  stagesProblem: string | null;
};

/** How long a job may take, and whether the servers take turns. */
export function RunOptions({
  onTimeLimitChange,
  timeLimitProblem,
  timeLimitSecs,
  ...order
}: OrderProps & {
  onTimeLimitChange: (seconds: number | null) => void;
  timeLimitProblem: string | null;
  timeLimitSecs: number | null;
}) {
  return (
    <div className="runOptions">
      <Field
        error={timeLimitProblem}
        help="A server that is offline is waited for just as long."
        label="Time limit"
      >
        <DurationInput onChange={onTimeLimitChange} value={timeLimitSecs} />
      </Field>
      <DeliveryOrder {...order} />
    </div>
  );
}

function StageFields({
  onChange,
  problem,
  servers,
  stages,
}: {
  onChange: (stages: Stages) => void;
  problem: string | null;
  servers: readonly AgentView[];
  stages: Stages;
}) {
  const nameMode = usePanelDisplaySettings().vpsNameDisplayMode;
  const known = servers.some(({ id }) => id === stages.firstServer);
  return (
    <>
      <Field
        error={problem}
        label={
          stages.additionalFirstServers?.length ? "First group" : "First server"
        }
      >
        <Select
          className="runFirstServer"
          onChange={(event) =>
            onChange({
              ...stages,
              firstServer: event.target.value,
              additionalFirstServers: [],
            })
          }
          value={
            known && !stages.additionalFirstServers?.length
              ? stages.firstServer
              : ""
          }
        >
          {!!stages.additionalFirstServers?.length && (
            <option disabled value="">
              {[stages.firstServer, ...stages.additionalFirstServers].join(
                ", ",
              )}
            </option>
          )}
          {!known && !stages.additionalFirstServers?.length && (
            <option disabled value="">
              Choose a server
            </option>
          )}
          {servers.map((server) => (
            <option key={server.id} value={server.id}>
              {formatVpsName(server, nameMode)}
            </option>
          ))}
        </Select>
      </Field>
      <Checkbox
        checked={stages.pauseAfterFirst}
        hint="Look at the result, then continue on the job's page"
        label={
          stages.additionalFirstServers?.length
            ? "Wait for me after the first group"
            : "Wait for me after the first server"
        }
        onChange={(pauseAfterFirst) => onChange({ ...stages, pauseAfterFirst })}
      />
      <div className="runStageNumbers">
        <NumberField
          {...STAGE_LIMITS.batchSize}
          label="Then at a time"
          onChange={(batchSize) =>
            onChange({ ...stages, batchSize: batchSize ?? Number.NaN })
          }
          unit="servers"
          value={numberOrNull(stages.batchSize)}
        />
        <Field label="Wait in between">
          <DurationInput
            maxUnit="hours"
            onChange={(seconds) =>
              onChange({ ...stages, batchDelaySecs: seconds ?? 0 })
            }
            value={stages.batchDelaySecs || null}
          />
        </Field>
        <NumberField
          {...STAGE_LIMITS.maxFailures}
          help="With one failure more, the job pauses until you look at it."
          label="Failures allowed"
          onChange={(maxFailures) =>
            onChange({ ...stages, maxFailures: maxFailures ?? Number.NaN })
          }
          value={numberOrNull(stages.maxFailures)}
        />
      </div>
    </>
  );
}

function numberOrNull(value: number): number | null {
  return Number.isNaN(value) ? null : value;
}

export function DeliveryOrder({
  servers,
  staged,
  stages,
  stagesProblem,
  onStagedChange,
  onStagesChange,
}: OrderProps) {
  return (
    <>
      <div className="field runOrder">
        <span className="fieldLabel">Order</span>
        <Segmented
          label="Order"
          onChange={(order) => onStagedChange(order === "stages")}
          options={[
            { label: "All at once", value: "once" },
            { label: "In stages", value: "stages" },
          ]}
          value={staged ? "stages" : "once"}
        />
      </div>
      {staged && (
        <StageFields
          onChange={onStagesChange}
          problem={stagesProblem}
          servers={servers}
          stages={stages}
        />
      )}
    </>
  );
}
