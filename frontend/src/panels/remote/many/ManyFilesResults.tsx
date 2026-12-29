import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { JobLink, useNavigation, useServers } from "../../../console/navigation";
import {
  baseJobType,
  countOutcomes,
  outcomeText,
  outcomeTone,
  targetIsFinal,
} from "../../../jobLabels";
import { failedServers, waitingForServer } from "../../../jobResults";
import { useByteCountFormatter } from "../../../panelDisplay";
import { serverCount, serverReach } from "../../../runTargets";
import { saveBlob } from "../../../saveBlob";
import { selectorExpressionForClientIds } from "../../../searchExpression";
import type { JobHistoryRecord } from "../../../types";
import { Button } from "../../../ui/controls";
import { Empty, LoadingRows, Meter, Notice, Status } from "../../../ui/display";
import { Section } from "../../../ui/page";
import { HeldBack } from "../../jobs/HeldBack";
import { isMissing } from "../files/fileErrors";
import { pathName } from "../files/paths";
import { counted } from "../text";
import { describeTransferError } from "../transfers/transferErrors";
import { compareCollected, outcomeGroups } from "./compareFiles";
import { FileVersions } from "./FileVersions";
import { startedRun } from "./lastRun";
import type { ManyFilesForm } from "./manyFilesForm";
import { requestManyFiles } from "./manyFilesRequest";
import { manyFilesWords } from "./manyFilesWords";
import { ServerNames } from "./ServerNames";
import { useFileAnswers, useJobRecord } from "./useFileAnswers";

/** What became of a file job: server by server, and the files side by side. */
export function ManyFilesResults({ jobId }: { jobId: string }) {
  const { setTab } = useNavigation();
  const { error, job, retry } = useJobRecord(jobId);
  if (job && !baseJobType(job.command_type).startsWith("file_")) {
    return (
      <Empty
        actions={<JobLink id={jobId}>Open the job</JobLink>}
        title="This job did not work with files"
      />
    );
  }
  if (job) return <Results job={job} />;
  return error ? (
    <div className="remMany">
      <Notice
        action={
          <span className="btnRow">
            <Button onClick={() => setTab(null)} size="sm">
              Start something new
            </Button>
            <Button onClick={retry} size="sm">
              Retry
            </Button>
          </span>
        }
        title="Could not load the results"
        tone="bad"
      >
        {error}
      </Notice>
    </div>
  ) : (
    <LoadingRows label="Loading the results" />
  );
}

function Results({ job }: { job: JobHistoryRecord }) {
  const { permissions } = useConsole();
  const { setTab } = useNavigation();
  const { byId, name } = useServers();
  const formatBytes = useByteCountFormatter();
  const { answers, error, finished, targets } = useFileAnswers(job);
  const started = startedRun(job.id);
  const path =
    (started && "path" in started.operation ? started.operation.path : null) ??
    [...answers.values()].find((answer) => answer.path)?.path ??
    null;
  const groups = useMemo(
    () => outcomeGroups(targets, answers),
    [answers, targets],
  );
  const counts = countOutcomes(
    targets.map((target) => target.status),
    job.target_count,
  );
  const isOffline = (clientId: string) => {
    const server = byId.get(clientId);
    return server !== undefined && serverReach(server) === "offline";
  };
  const failed = finished ? failedServers(targets) : [];
  const missing = useMemo(
    () =>
      targets
        .filter(
          ({ message, status }) =>
            status === "failed" && isMissing(message ?? ""),
        )
        .map(({ client_id: id }) => id),
    [targets],
  );
  const done = targets.filter((target) => targetIsFinal(target.status)).length;

  /** Back to the form, with what is known of this run filled in. */
  function again(servers: readonly string[], change: Partial<ManyFilesForm>) {
    requestManyFiles(
      { ...formOf(job, path, started?.form ?? null), ...change },
      selectorExpressionForClientIds([...servers]),
    );
    setTab(null);
  }

  return (
    <div className="remMany">
      <div className="remManyHead">
        <h2>{titleOf(job, path, started, formatBytes)}</h2>
        <div className="btnRow">
          {failed.length > 0 && failed.length < job.target_count && (
            <Button
              disabledReason={permissions.runJobs ? null : LOOK}
              onClick={() => again(failed, {})}
            >
              {failed.length === 1
                ? `Run again on ${name(failed[0])}`
                : `Run again on the ${failed.length} that failed`}
            </Button>
          )}
          <Button
            icon={ArrowLeft}
            onClick={() => again(targets.map(({ client_id: id }) => id), {})}
          >
            Change and run again
          </Button>
        </div>
      </div>
      <div className="remManyProgress">
        <Status pulse={!finished} tone={outcomeTone(counts)}>
          {outcomeText(counts, waitingForServer(targets, isOffline).length)}
        </Status>
        {!finished && (
          <Meter
            label={`${done} of ${serverCount(job.target_count)} have answered`}
            tone="accent"
            value={(done / Math.max(1, job.target_count)) * 100}
          />
        )}
        <span className="remLinkAlone">
          <JobLink id={job.id}>Open the job</JobLink>
        </span>
      </div>
      <HeldBack
        clientIds={targets
          .filter(
            ({ client_id: id, status }) => status === "queued" && !isOffline(id),
          )
          .map(({ client_id: id }) => id)}
        jobId={job.id}
        version={targets}
      />
      {error && (
        <Notice tone="warn">{error} Trying again.</Notice>
      )}
      {baseJobType(job.command_type) === "file_download" && (
        <Collected
          answers={answers}
          job={job}
          missing={missing}
          onUse={again}
          path={path}
        />
      )}
      {groups.length > 0 && (
        <Section title="Servers">
          <ul className="remOutcomes">
            {groups.map((group) => (
              <li key={group.key}>
                <Status tone={group.tone}>{group.label}</Status>
                <div>
                  {group.reason && <p>{group.reason}</p>}
                  <span className="muted">
                    {group.clientIds.length > 1 &&
                      `${serverCount(group.clientIds.length)}: `}
                    <ServerNames clientIds={group.clientIds} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

const LOOK = "Your account can look at files, but not change anything";

function Collected({
  answers,
  job,
  missing,
  onUse,
  path,
}: {
  answers: ReturnType<typeof useFileAnswers>["answers"];
  job: JobHistoryRecord;
  /** Servers where nothing has this path. */
  missing: readonly string[];
  onUse: (servers: readonly string[], change: Partial<ManyFilesForm>) => void;
  path: string | null;
}) {
  const { dashboard } = useConsole();
  const comparison = useMemo(
    () => compareCollected(answers, missing),
    [answers, missing],
  );
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const servers = [...answers.keys()];
  const name = path ? pathName(path) : "files";

  async function saveAll() {
    setSaving(true);
    setProblem(null);
    try {
      saveBlob(
        await dashboard.downloadFileDownloadBundle(job.id, servers),
        `${name === "/" ? "root" : name}-${servers.length}-servers.tar`,
      );
    } catch (error) {
      setProblem(describeTransferError(error).text);
    } finally {
      setSaving(false);
    }
  }

  if (servers.length === 0) return null;
  return (
    <Section
      actions={
        <Button busy={saving} onClick={() => void saveAll()}>
          {servers.length === 1
            ? "Save the file"
            : `Save all ${counted(servers.length, "file")}`}
        </Button>
      }
      title="Comparison"
    >
      {problem && (
        <Notice onDismiss={() => setProblem(null)} title="Could not save" tone="bad">
          {problem}
        </Notice>
      )}
      <FileVersions
        comparison={comparison}
        jobId={job.id}
        missing={missing.length}
        name={name}
        onUse={(file, others) =>
          onUse(others, {
            action: "send",
            existing: "replace",
            file,
            path: path ?? "",
          })
        }
        servers={servers.length}
      />
    </Section>
  );
}

const FORM_ACTIONS: Record<string, ManyFilesForm["action"]> = {
  file_chmod: "chmod",
  file_chown: "chown",
  file_copy: "copy",
  file_delete: "delete",
  file_download: "fetch",
  file_mkdir: "mkdir",
  file_push: "send",
  file_push_chunked: "send",
  file_rename: "move",
  file_write_text: "write",
};

/** The whole form while it is remembered, else what the results still say. */
function formOf(
  job: JobHistoryRecord,
  path: string | null,
  form: ManyFilesForm | null,
) {
  return (
    form ?? {
      action: FORM_ACTIONS[baseJobType(job.command_type)] ?? "fetch",
      ...(path ? { path } : {}),
    }
  );
}

function titleOf(
  job: JobHistoryRecord,
  path: string | null,
  started: ReturnType<typeof startedRun>,
  formatBytes: (bytes: number) => string,
): string {
  if (baseJobType(job.command_type) === "file_download") {
    return `${path ?? "Files"} from ${serverCount(job.target_count)}`;
  }
  return started
    ? manyFilesWords(started.operation, job.target_count, formatBytes)
        .confirmLabel
    : `${path ?? "Files"} on ${serverCount(job.target_count)}`;
}
