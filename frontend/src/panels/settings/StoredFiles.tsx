import { useId, useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LazyDetails } from "../../components/RequestDetails";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useLoadedOnce } from "../../hooks/useLoadedOnce";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { maintenanceStatusLook } from "../../jobLabels";
import { useByteCountFormatter } from "../../panelDisplay";
import type {
  ArtifactCleanupPreviewRecord,
  ServerJobRecord,
} from "../../types";
import { Button, Checkbox, Select, TextInput } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  Notice,
  Status,
  Time,
} from "../../ui/display";
import { Disclosure, Section } from "../../ui/page";
import { formatTime } from "../../utils";
import {
  cleanupCount,
  cleanupError,
  cleanupProblem,
  cleanupRefusal,
  cleanupResult,
  cleanupTypes,
  cutoffDate,
  daysProblem,
  FILE_STATES,
  FILE_TYPES,
  fileCount,
  fileTypeLabel,
  fileTypeLabels,
  MAX_DAYS,
  storedBetween,
  type CleanupChoice,
  type FileState,
} from "./fileCleanup";
import { PreferenceRow } from "./PreferenceRow";
import { useFileCleanup, type FileCleanup } from "./useFileCleanup";

const REFRESH_MS = 60_000;
const REFRESH_WHILE_DELETING_MS = 5_000;

/** Deletes files nobody needs any more, and shows what earlier runs did. */
export function StoredFiles({ views }: { views: ReactNode }) {
  const cleanup = useFileCleanup();
  return (
    <>
      <div className="toolbar cfgServerTools">{views}</div>
      <Section
        description="Files stay until they are deleted here. What the backup history still uses is always kept."
        title="Delete stored files"
      >
        <CleanupForm cleanup={cleanup} />
        {cleanup.preview && (
          <CleanupAnswer cleanup={cleanup} preview={cleanup.preview} />
        )}
      </Section>
      <EarlierCleanups />
    </>
  );
}

/* What to delete ------------------------------------------------------------------------ */

function CleanupForm({ cleanup }: { cleanup: FileCleanup }) {
  const { change, checking, choice, error } = cleanup;
  const wrongDays = daysProblem(choice.days);
  const id = useId();
  return (
    <form
      className="setForm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!cleanupProblem(choice) && !checking) cleanup.check();
      }}
    >
      <div className="cfgRows">
        <PreferenceRow group label="Kinds of files">
          <div className="setChecks">
            {FILE_TYPES.map((type) => (
              <Checkbox
                checked={choice.types.includes(type.value)}
                hint={type.detail}
                key={type.value}
                label={type.label}
                onChange={(chosen) =>
                  change({
                    types: FILE_TYPES.map((entry) => entry.value).filter(
                      (value) =>
                        value === type.value
                          ? chosen
                          : choice.types.includes(value),
                    ),
                  })
                }
              />
            ))}
          </div>
        </PreferenceRow>
        <PreferenceRow
          htmlFor={`${id}-days`}
          label="Older than"
          note={wrongDays ? undefined : ageNote(choice)}
        >
          <TextInput
            aria-describedby={wrongDays ? `${id}-wrong` : undefined}
            aria-invalid={wrongDays ? true : undefined}
            aria-label="Older than, in days"
            id={`${id}-days`}
            inputMode="numeric"
            max={MAX_DAYS}
            min={0}
            onChange={(event) =>
              change({
                days:
                  event.target.value.trim() === ""
                    ? null
                    : Number(event.target.value),
              })
            }
            type="number"
            unit="days"
            value={choice.days ?? ""}
          />
          {wrongDays && (
            <span className="fieldError" id={`${id}-wrong`} role="alert">
              {wrongDays}
            </span>
          )}
        </PreferenceRow>
      </div>
      <Disclosure label="More conditions" summary={moreText(choice)}>
        <div className="cfgRows">
          <PreferenceRow htmlFor={`${id}-state`} label="State">
            <Select
              id={`${id}-state`}
              onChange={(event) =>
                change({ state: event.target.value as FileState })
              }
              options={FILE_STATES}
              value={choice.state}
            />
          </PreferenceRow>
          <PreferenceRow
            help="The place of a file in the storage, for example file-transfer-sources/ for files sent to servers."
            htmlFor={`${id}-path`}
            label="Path starts with"
          >
            <TextInput
              code
              id={`${id}-path`}
              onChange={(event) => change({ path: event.target.value })}
              value={choice.path}
            />
          </PreferenceRow>
          <PreferenceRow
            help='It can use artifact.size, artifact.client, artifact.job, artifact.stream and artifact.sha256, for example artifact.size > 10000000 && artifact.client = "edge-01".'
            htmlFor={`${id}-condition`}
            label="Condition"
          >
            <TextInput
              code
              id={`${id}-condition`}
              onChange={(event) => change({ condition: event.target.value })}
              value={choice.condition}
            />
          </PreferenceRow>
        </div>
      </Disclosure>
      {error && (
        <Notice title="The files could not be checked" tone="bad">
          {error}
        </Notice>
      )}
      <div>
        <Button
          busy={checking}
          disabledReason={cleanupProblem(choice)}
          type="submit"
          variant={cleanup.preview ? "default" : "primary"}
        >
          See what would be deleted
        </Button>
      </div>
    </form>
  );
}

function ageNote(choice: CleanupChoice): string {
  return choice.days
    ? `Stored before ${cutoffDate(choice.days, Date.now())} (UTC)`
    : "Files of any age";
}

/** What is set inside, so nobody has to open it to check. */
function moreText({ condition, path, state }: CleanupChoice): string {
  return [
    `State: ${FILE_STATES.find((entry) => entry.value === state)?.label}`,
    path.trim() && `path ${path.trim()}`,
    condition.trim() && "a condition of your own",
  ]
    .filter(Boolean)
    .join(", ");
}

/* What would happen --------------------------------------------------------------------- */

const EXAMPLES = 5;

function CleanupAnswer({
  cleanup,
  preview,
}: {
  cleanup: FileCleanup;
  preview: ArtifactCleanupPreviewRecord;
}) {
  const formatBytes = useByteCountFormatter();
  const count = cleanupCount(preview);
  if (preview.matched_count === 0) {
    return (
      <div aria-live="polite" className="setAnswer">
        <Notice title="No file matches" tone="info">
          Nothing would be deleted.
        </Notice>
      </div>
    );
  }
  if (!count) {
    return (
      <div aria-live="polite" className="setAnswer">
        <Notice title="These files cannot be deleted from here" tone="warn">
          {fileCount(preview.matched_count)} match, but the control plane did not
          say which of them are still used.
        </Notice>
      </div>
    );
  }
  const examples = (preview.representative_objects ?? []).slice(0, EXAMPLES);
  return (
    <div aria-live="polite" className="setAnswer">
      <h3>
        {count.deleted === 0
          ? `None of the ${fileCount(preview.matched_count)} that match would be deleted`
          : `${fileCount(count.deleted)} would be deleted`}
      </h3>
      <Facts
        items={[
          (count.kept > 0 || !!preview.in_progress_count) && {
            label: "Matched",
            value: `${fileCount(preview.matched_count)}, ${formatBytes(preview.matched_bytes)}`,
          },
          count.deleted > 0 &&
            (preview.deletable_bytes != null ||
              count.deleted === preview.matched_count) && {
              label: "To free",
              value: formatBytes(
                preview.deletable_bytes ?? preview.matched_bytes,
              ),
            },
          count.kept > 0 && {
            label: "Kept",
            value: `${fileCount(count.kept)}, still used by the backup history`,
          },
          !!preview.in_progress_count && {
            label: "In progress",
            value: `${fileCount(preview.in_progress_count)} in another operation, skipped`,
          },
          { label: "Stored", value: storedBetween(preview) },
        ]}
      />
      {examples.length > 0 && (
        <div className="tableScroll">
          <table className="plainTable setExamples">
            <caption>
              {preview.matched_count > examples.length
                ? `The ${examples.length} oldest`
                : "The files"}
            </caption>
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Kind</th>
                <th data-align="end" scope="col">
                  Size
                </th>
                <th data-align="end" scope="col">
                  Stored
                </th>
              </tr>
            </thead>
            <tbody>
              {examples.map((file) => (
                <tr key={`${file.domain}:${file.object_key}`}>
                  <td>
                    <code>{file.object_key}</code>
                    {file.reference_protected ? (
                      <span className="muted"> stays, still used</span>
                    ) : (
                      file.reason && (
                        <span className="muted"> · {file.reason}</span>
                      )
                    )}
                  </td>
                  <td>{fileTypeLabel(file.domain)}</td>
                  <td data-align="end">{formatBytes(file.size_bytes)}</td>
                  <td data-align="end">
                    <Time empty="–" value={file.created_at} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <LazyDetails>
        <Facts
          items={[
            { label: "Condition", value: <code>{preview.expression}</code> },
            {
              label: "Checked files",
              value: (
                <CopyValue label="hash" value={preview.preview_hash} />
              ),
            },
          ]}
        />
      </LazyDetails>
      <div className="btnRow">
        {count.deleted > 0 && (
          <Button onClick={cleanup.remove} variant="danger">
            Delete {fileCount(count.deleted)}
          </Button>
        )}
        <Button busy={cleanup.exporting} onClick={cleanup.exportReview}>
          Download full list
        </Button>
      </div>
    </div>
  );
}

/* What earlier runs did ------------------------------------------------------------------ */

function EarlierCleanups() {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const formatBytes = useByteCountFormatter();
  const { loadServerJobs, serverJobs: jobs, serverJobsError: error } = dashboard;
  const loaded = useLoadedOnce(loadServerJobs);
  const active = jobs.some(
    (job) => job.status === "queued" || job.status === "running",
  );
  useSteadyRefresh(
    loadServerJobs,
    active ? REFRESH_WHILE_DELETING_MS : REFRESH_MS,
  );
  const columns = useMemo(() => historyColumns(formatBytes), [formatBytes]);
  return (
    <Section flush title="Earlier clean-ups">
      {error && (
        <div className="pageNotice">
          <Notice
            action={
              <Button onClick={() => void loadServerJobs()} size="sm">
                Try again
              </Button>
            }
            title={
              jobs.length > 0
                ? "Could not refresh. You see the last known state."
                : "The earlier clean-ups cannot be read"
            }
            tone="warn"
          >
            {error}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        defaultSorting={[{ desc: true, id: "started" }]}
        detailTitle={() => "Clean-up"}
        empty={
          error ? (
            <Empty compact title="Nothing to show" />
          ) : (
            <Empty compact title="No clean-ups yet" />
          )
        }
        getRowId={(job) => job.id}
        itemLabel="clean-ups"
        loading={!loaded && jobs.length === 0}
        renderExpandedRow={(job) => <CleanupDetails job={job} />}
        rowActions={[
          {
            hidden: ([job]) => job.status !== "queued",
            label: "Cancel",
            onSelect: ([job]) =>
              void confirm({
                cancelLabel: "Keep it",
                confirmLabel: "Cancel clean-up",
                detail: "It has not started yet, so no file is deleted.",
                run: () =>
                  dashboard.cancelServerJob(job.id).catch((failure: unknown) => {
                    throw new Error(cleanupRefusal(failure));
                  }),
                title: "Cancel this clean-up?",
              }),
          },
        ]}
        rows={jobs}
        searchPlaceholder="Filter by ID, state, file type or condition"
        searchable={jobs.length > 10}
        storageKey="vpsman.jobs.serverJobs"
        title="Earlier clean-ups"
      />
    </Section>
  );
}

function historyColumns(
  formatBytes: (value: number) => string,
): ConsoleDataGridColumn<ServerJobRecord>[] {
  return [
    {
      cell: (job) => <Time value={job.created_at} />,
      header: "Started",
      id: "started",
      sortValue: (job) => job.created_at,
      width: "fit",
    },
    {
      cell: (job) => {
        const look = maintenanceStatusLook(job.status);
        return (
          <Status pulse={look.active} tone={look.tone}>
            {look.label}
          </Status>
        );
      },
      header: "State",
      id: "state",
      mobileState: true,
      searchValue: (job) => maintenanceStatusLook(job.status).label,
      sortValue: (job) => job.status,
      width: "fit",
    },
    {
      cell: (job) => cleanupError(job) ?? cleanupResult(job),
      header: "Result",
      id: "result",
      minSize: 200,
      searchValue: (job) =>
        [job.id, job.expression, cleanupError(job) ?? cleanupResult(job)].join(
          " ",
        ),
      width: "grow",
    },
    {
      align: "end",
      cell: (job) =>
        job.deleted_bytes > 0 ? (
          formatBytes(job.deleted_bytes)
        ) : (
          <span className="muted">–</span>
        ),
      header: "Freed",
      id: "freed",
      sortValue: (job) => job.deleted_bytes,
      width: "fit",
    },
    {
      cell: (job) =>
        fileTypeLabels(cleanupTypes(job)) || <span className="muted">–</span>,
      header: "Kinds",
      hideBelow: 800,
      id: "kinds",
      searchValue: (job) => fileTypeLabels(cleanupTypes(job)),
      size: 220,
      width: "grow",
    },
  ];
}

function CleanupDetails({ job }: { job: ServerJobRecord }) {
  const formatBytes = useByteCountFormatter();
  const look = maintenanceStatusLook(job.status);
  const problem = cleanupError(job);
  return (
    <div className="setForm">
      {problem && (
        <Notice title="It did not finish" tone="bad">
          {problem}
        </Notice>
      )}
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
          { label: "Result", value: cleanupResult(job) },
          { label: "Freed", value: formatBytes(job.deleted_bytes) },
          {
            label: "Matched",
            value: `${fileCount(job.matched_count)}, ${formatBytes(job.matched_bytes)}`,
          },
          { label: "Kinds", value: fileTypeLabels(cleanupTypes(job)) || "–" },
          { label: "Started", value: formatTime(job.created_at) },
          {
            label: "Finished",
            value: job.completed_at ? formatTime(job.completed_at) : "–",
          },
        ]}
      />
      <LazyDetails>
        <Facts
          items={[
            { label: "Condition", value: <code>{job.expression ?? "–"}</code> },
            {
              label: "Clean-up ID",
              value: <CopyValue label="clean-up ID" value={job.id} />,
            },
          ]}
        />
      </LazyDetails>
    </div>
  );
}
