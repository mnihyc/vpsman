import { durationText } from "../../jobLabels";
import { automaticJobTimeout } from "../../jobMaxTimeout";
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
import { Disclosure } from "../../ui/page";
import { formatVpsName } from "../../utils";
import { NumberField } from "./WhatFields";

/** Time limit, order and terminal. Closed, it still says what is set. */
export function RunOptions({
  onStagedChange,
  onStagesChange,
  onTerminalChange,
  onTimeLimitChange,
  servers,
  staged,
  stages,
  stagesProblem,
  terminal,
  timeLimitProblem,
  timeLimitSecs,
}: {
  onStagedChange: (staged: boolean) => void;
  onStagesChange: (stages: Stages) => void;
  onTerminalChange: (terminal: boolean) => void;
  onTimeLimitChange: (seconds: number | null) => void;
  /** The servers the job would be submitted for. */
  servers: readonly AgentView[];
  staged: boolean;
  stages: Stages;
  stagesProblem: string | null;
  /** Null for everything but a command, which alone can have one. */
  terminal: boolean | null;
  timeLimitProblem: string | null;
  timeLimitSecs: number | null;
}) {
  const limit = durationText(timeLimitSecs ?? automaticJobTimeout());
  return (
    <Disclosure
      label="Options"
      needed={stagesProblem ?? timeLimitProblem ?? staged}
      summary={`Stops after ${limit}, ${staged ? "in stages" : "all at once"}${terminal ? ", in a terminal" : ""}`}
    >
      <div className="runOptions">
        <Field
          error={timeLimitProblem}
          hint="A server that is offline is waited for just as long."
          label="Time limit"
        >
          <DurationInput onChange={onTimeLimitChange} value={timeLimitSecs} />
        </Field>
        <DeliveryOrder
          {...{
            servers,
            staged,
            stages,
            stagesProblem,
            onStagedChange,
            onStagesChange,
          }}
        />
        {terminal !== null && (
          <Checkbox
            checked={terminal}
            hint="For programs that do not work without one. Output and errors then arrive as one text."
            label="Give the command a terminal"
            onChange={onTerminalChange}
          />
        )}
      </div>
    </Disclosure>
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
      </div>
      <NumberField
        {...STAGE_LIMITS.maxFailures}
        hint="With one failure more, the job pauses until you look at it"
        label="Failures allowed"
        onChange={(maxFailures) =>
          onChange({ ...stages, maxFailures: maxFailures ?? Number.NaN })
        }
        value={numberOrNull(stages.maxFailures)}
      />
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
}: Pick<
  Parameters<typeof RunOptions>[0],
  | "servers"
  | "staged"
  | "stages"
  | "stagesProblem"
  | "onStagedChange"
  | "onStagesChange"
>) {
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
