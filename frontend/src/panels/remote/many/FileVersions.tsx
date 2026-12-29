import { useEffect, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useByteCountFormatter } from "../../../panelDisplay";
import { serverCount } from "../../../runTargets";
import { saveBlob } from "../../../saveBlob";
import { Button } from "../../../ui/controls";
import { LoadingRows, Notice, Status } from "../../../ui/display";
import { Dialog } from "../../../ui/overlays";
import { DiffView } from "../files/DiffView";
import { decodeTextStrict } from "../files/textDocument";
import { describeTransferError } from "../transfers/transferErrors";
import type { FileComparison, FileVersion } from "./compareFiles";
import { ServerNames } from "./ServerNames";

const PATHS_SHOWN = 100;

/** Says whether a path is the same everywhere, and if not, who has what. */
export function FileVersions({
  comparison,
  jobId,
  missing,
  name,
  onUse,
  servers,
}: {
  comparison: FileComparison;
  jobId: string;
  /** How many servers have nothing with this path. */
  missing: number;
  name: string;
  /** Fills the form in to send one version to the servers without it. */
  onUse: (file: File, others: string[]) => void;
  servers: number;
}) {
  const everywhere =
    missing > 0
      ? `on the ${serverCount(servers)} that ${servers === 1 ? "has" : "have"} it`
      : `on all ${servers} servers`;
  switch (comparison.kind) {
    case "nothing":
      return <p className="muted">There is nothing to compare it with.</p>;
    case "same":
      return (
        <Status tone="ok">
          {comparison.files === null
            ? `The same file ${everywhere}`
            : `The same ${comparison.files === 1 ? "file" : `${comparison.files} files`} ${everywhere}`}
        </Status>
      );
    case "versions":
      return (
        <Versions
          jobId={jobId}
          name={name}
          onUse={onUse}
          versions={comparison.versions}
        />
      );
    case "unlisted":
      return (
        <>
          <p>
            The folders are not the same. They hold too much for the servers to
            say where they differ.
          </p>
          <VersionServers versions={comparison.versions} />
        </>
      );
    case "paths":
      return <Paths paths={comparison.paths} />;
  }
}

/** One file with several contents, each with the servers that have it. */
function Versions({
  jobId,
  name,
  onUse,
  versions,
}: {
  jobId: string;
  name: string;
  onUse: (file: File, others: string[]) => void;
  versions: FileVersion[];
}) {
  const { dashboard } = useConsole();
  const formatBytes = useByteCountFormatter();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [compared, setCompared] = useState<number | null>(null);
  const read = (version: FileVersion) =>
    dashboard.downloadFileDownloadForClient(jobId, version.clientIds[0]);

  async function withFile(version: FileVersion, use: (blob: Blob) => void) {
    setBusy(version.key);
    setProblem(null);
    try {
      use(await read(version));
    } catch (error) {
      setProblem(describeTransferError(error).text);
    } finally {
      setBusy(null);
    }
  }

  const contents = versions.filter(({ what }) => what !== "missing").length;
  return (
    <>
      <p>
        {contents === 1
          ? `${name} is the same where it exists, but some servers do not have it.`
          : `${name} is not the same everywhere. There are ${contents} versions.`}
      </p>
      {problem && (
        <Notice onDismiss={() => setProblem(null)} tone="bad">
          {problem}
        </Notice>
      )}
      <ol className="remVersions">
        {versions.map((version, index) => (
          <li aria-label={versionLabel(version, index)} key={version.key}>
            <div>
              <strong>{versionLabel(version, index)}</strong>{" "}
              <span className="muted">
                {version.what === "folder"
                  ? "a folder"
                  : version.sizeBytes !== null &&
                    formatBytes(version.sizeBytes)}{" "}
                on {serverCount(version.clientIds.length)}
              </span>
              <br />
              <ServerNames clientIds={version.clientIds} />
            </div>
            {version.what === "file" && (
              <div className="btnRow">
                {index > 0 && versions[0].what === "file" && (
                  <Button onClick={() => setCompared(index)} size="sm">
                    Compare with version 1
                  </Button>
                )}
                <Button
                  busy={busy === version.key}
                  onClick={() =>
                    void withFile(version, (blob) =>
                      onUse(
                        new File([blob], name),
                        versions
                          .filter((other) => other !== version)
                          .flatMap((other) => other.clientIds),
                      ),
                    )
                  }
                  size="sm"
                >
                  Send to the others
                </Button>
                <Button
                  onClick={() =>
                    void withFile(version, (blob) => saveBlob(blob, name))
                  }
                  size="sm"
                  variant="quiet"
                >
                  Save
                </Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {compared !== null && (
        <CompareDialog
          name={name}
          number={compared + 1}
          onClose={() => setCompared(null)}
          read={() => Promise.all([read(versions[0]), read(versions[compared])])}
        />
      )}
    </>
  );
}

function versionLabel({ what }: FileVersion, index: number): string {
  return what === "missing" ? "Not there" : `Version ${index + 1}`;
}

function CompareDialog({
  name,
  number,
  onClose,
  read,
}: {
  name: string;
  number: number;
  onClose: () => void;
  read: () => Promise<[Blob, Blob]>;
}) {
  const [texts, setTexts] = useState<[string, string] | "binary" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [load] = useState(() => read);
  useEffect(() => {
    let current = true;
    load()
      .then((blobs) =>
        Promise.all(
          blobs.map(async (blob) =>
            decodeTextStrict(new Uint8Array(await blob.arrayBuffer())),
          ),
        ),
      )
      .then(([first, second]) => {
        if (!current) return;
        setTexts(
          first === null || second === null ? "binary" : [first, second],
        );
      })
      .catch((error: unknown) => {
        if (current) setProblem(describeTransferError(error).text);
      });
    return () => {
      current = false;
    };
  }, [load]);
  return (
    <Dialog
      footer={<Button onClick={onClose}>Close</Button>}
      onClose={onClose}
      open
      size="lg"
      title={`${name}: from version 1 to version ${number}`}
    >
      {problem ? (
        <Notice title="Could not read the files" tone="bad">
          {problem}
        </Notice>
      ) : texts === null ? (
        <LoadingRows label="Reading both versions" rows={4} />
      ) : texts === "binary" ? (
        <p>
          These are not text files, so the console cannot show where they
          differ.
        </p>
      ) : (
        <DiffView after={texts[1]} before={texts[0]} />
      )}
    </Dialog>
  );
}

/** Folders: every path that is not the same on all servers. */
function Paths({
  paths,
}: {
  paths: { path: string; versions: FileVersion[] }[];
}) {
  const [shown, setShown] = useState(PATHS_SHOWN);
  return (
    <>
      <p>
        {paths.length === 1
          ? "One path is not the same everywhere."
          : `${paths.length.toLocaleString("en-US")} paths are not the same everywhere.`}
      </p>
      <ul className="remVersions">
        {paths.slice(0, shown).map(({ path, versions }) => (
          <li key={path}>
            <div>
              <code>{path}</code>
              <VersionServers versions={versions} />
            </div>
          </li>
        ))}
      </ul>
      {paths.length > shown && (
        <div>
          <Button onClick={() => setShown((count) => count + PATHS_SHOWN)}>
            Show more
          </Button>
        </div>
      )}
    </>
  );
}

function VersionServers({ versions }: { versions: FileVersion[] }) {
  const formatBytes = useByteCountFormatter();
  // Two versions of the same size would read the same without a number.
  const files = versions.filter(({ what }) => what === "file");
  return (
    <ul className="remPaths">
      {versions.map((version) => (
        <li key={version.key}>
          <span className="muted">
            {version.what === "missing"
              ? "Not there"
              : version.what === "folder"
                ? "A folder"
                : version.what === "link"
                  ? `A link to ${version.key.slice("link:".length) || "nowhere"}`
                  : version.what === "file"
                    ? `${files.length > 1 ? `Version ${files.indexOf(version) + 1}, ` : ""}${version.sizeBytes === null ? "size not known" : formatBytes(version.sizeBytes)}`
                    : "Something else"}
            :{" "}
          </span>
          <ServerNames clientIds={version.clientIds} />
        </li>
      ))}
    </ul>
  );
}
