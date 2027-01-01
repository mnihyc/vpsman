import { JobLink } from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Empty } from "../../../ui/display";
import { ToolNotice } from "../ToolNotices";
import { isRefusedForLinks } from "./fileErrors";
import { pathName } from "./paths";
import type { DownloadProblem } from "./useDownloads";
import type { FolderChanges } from "./useFolderChanges";
import type { FolderProblem } from "./useFolders";
import type { useOpenFile } from "./useOpenFile";

const REASONS_SHOWN = 3;

/** What went wrong last, and an edited file that is out of sight. */
export function FileNotices({
  changes,
  downloadProblem,
  draft,
  onCloseDownloadProblem,
  opener,
}: {
  changes: FolderChanges;
  downloadProblem: DownloadProblem | null;
  draft: { name: string; onOpen: () => void } | null;
  onCloseDownloadProblem: () => void;
  opener: ReturnType<typeof useOpenFile>;
}) {
  const { problem } = changes;
  const total = problem?.request.changes.length ?? 0;
  const links = problem?.failed.some(({ detail }) =>
    isRefusedForLinks(detail ?? ""),
  );
  return (
    <>
      {draft && (
        <ToolNotice
          action={
            <Button onClick={draft.onOpen} size="sm">
              Continue editing
            </Button>
          }
          title={`${draft.name} has changes that are not saved`}
        />
      )}
      {opener.problem && (
        <ToolNotice
          onDismiss={opener.clearProblem}
          title={`Could not open ${pathName(opener.problem.path)}`}
          tone="bad"
        >
          {opener.problem.text}{" "}
          {opener.problem.jobId && (
            <JobLink id={opener.problem.jobId}>Show the job</JobLink>
          )}
        </ToolNotice>
      )}
      {downloadProblem && (
        <ToolNotice
          onDismiss={onCloseDownloadProblem}
          title={`Could not download ${downloadProblem.name}`}
          tone="bad"
        >
          {downloadProblem.text}
        </ToolNotice>
      )}
      {problem && (
        <ToolNotice
          action={
            links ? (
              <Button onClick={() => void changes.copyLinkedFiles()} size="sm">
                Copy with the linked files
              </Button>
            ) : (
              <Button onClick={() => void changes.retry()} size="sm">
                Try again
              </Button>
            )
          }
          onDismiss={changes.clearProblem}
          title={
            total > 1
              ? `${problem.request.doing}: ${problem.failed.length} of ${total} did not work`
              : `${problem.request.doing} ${problem.failed[0].name} did not work`
          }
          tone="bad"
        >
          {problem.failed.slice(0, REASONS_SHOWN).map((failed) => (
            <span className="remReason" key={failed.name}>
              {total > 1 && <strong>{failed.name}: </strong>}
              {failed.text}{" "}
              {failed.jobId && (
                <JobLink id={failed.jobId}>Show the job</JobLink>
              )}
            </span>
          ))}
          {problem.failed.length > REASONS_SHOWN &&
            `${problem.failed.length - REASONS_SHOWN} more.`}
        </ToolNotice>
      )}
    </>
  );
}

/**
 * Why a folder could not be read: above the files that were read before, or
 * in their place when there are none.
 */
export function FolderProblemNotice({
  inPlace,
  onRetry,
  onUp,
  path,
  problem,
}: {
  inPlace: boolean;
  onRetry: () => void;
  /** Null for the top folder. */
  onUp: (() => void) | null;
  path: string;
  problem: FolderProblem;
}) {
  const title = `Could not read ${path}`;
  const size = inPlace ? "md" : "sm";
  const actions = (
    <>
      {onUp && (
        <Button onClick={onUp} size={size}>
          Go up
        </Button>
      )}
      <Button onClick={onRetry} size={size}>
        Try again
      </Button>
    </>
  );
  const text = (
    <>
      {problem.text}{" "}
      {problem.jobId && <JobLink id={problem.jobId}>Show the job</JobLink>}
    </>
  );
  return inPlace ? (
    <div role="alert">
      <Empty actions={actions} title={title}>
        {text}
      </Empty>
    </div>
  ) : (
    <ToolNotice
      action={<span className="btnRow">{actions}</span>}
      title={title}
      tone="bad"
    >
      {text}
    </ToolNotice>
  );
}
