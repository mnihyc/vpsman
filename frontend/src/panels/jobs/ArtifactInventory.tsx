import { useCallback } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, useServers } from "../../console/navigation";
import { FLEET_DETAIL_LIMIT } from "../../constants";
import { useLoadedOnce } from "../../hooks/useLoadedOnce";
import { useByteCountFormatter } from "../../panelDisplay";
import { Button } from "../../ui/controls";
import { CopyValue, Empty, Facts, Notice, Time } from "../../ui/display";
import { hasPermission } from "../access/permissions";

type Artifact = {
  id: string;
  type: string;
  name: string;
  state: string;
  size: number | null;
  hash: string;
  key: string;
  created: string;
  link: React.ReactNode;
};

/** A read-only inventory. Opening a record takes the operator back to the
 * workflow that owns it. Load these three collections only on this tab. */
export function ArtifactInventory() {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const bytes = useByteCountFormatter();
  const scopes = dashboard.operator?.scopes ?? [];
  const backups = hasPermission(scopes, "backups:read");
  const jobs = hasPermission(scopes, "jobs:read");
  const {
    loadBackupRequestArtifactProjections,
    loadAgentUpdateReleases,
    loadFileTransferSources,
  } = dashboard;
  const refresh = useCallback(async () => {
    await Promise.allSettled([
      ...(backups ? [loadBackupRequestArtifactProjections()] : []),
      ...(jobs ? [loadAgentUpdateReleases(), loadFileTransferSources()] : []),
    ]);
  }, [
    backups,
    jobs,
    loadBackupRequestArtifactProjections,
    loadAgentUpdateReleases,
    loadFileTransferSources,
  ]);
  const loaded = useLoadedOnce(refresh);
  const issues = [
    backups && dashboard.backupSourcesError(["requests", "artifacts"]),
    jobs &&
      dashboard.jobSourcesError(["agentUpdateReleases", "fileTransferSources"]),
  ].filter(Boolean);
  const runs = new Map(
    dashboard.backups.map((backup) => [backup.artifact_id, backup.id]),
  );
  const rows: Artifact[] = [];
  if (backups)
    for (const file of dashboard.backupArtifacts) {
      const run = runs.get(file.id);
      rows.push({
        id: file.id,
        name: name(file.client_id),
        type: "Backup",
        hash: file.sha256_hex,
        key: file.object_key,
        state: file.content_available ? file.status : "Unavailable",
        size: file.size_bytes,
        created: file.created_at,
        link: (
          <RouteButton view="Backups" subpage="requests" item={run}>
            {run ? "Open backup" : "Backup history"}
          </RouteButton>
        ),
      });
    }
  if (jobs) {
    for (const file of dashboard.fileTransferSources) {
      rows.push({
        id: file.id,
        name: file.name,
        type: "Saved file",
        hash: file.sha256_hex,
        key: file.object_key,
        state: file.status,
        size: file.size_bytes,
        created: file.created_at,
        link: (
          <RouteButton
            view="Remote Operations"
            subpage="transfers"
            tab={"saved:" + file.id}
          >
            Open saved file
          </RouteButton>
        ),
      });
    }
    for (const release of dashboard.agentUpdateReleases) {
      const link = (
        <RouteButton view="Automation" subpage="agent_updates" tab={release.id}>
          Open build
        </RouteButton>
      );
      const build = {
        id: release.id,
        name: release.name + " " + release.version + " · " + release.channel,
        state: release.status,
        created: release.created_at,
        link,
      };
      rows.push({
        ...build,
        type: "Agent",
        hash: release.artifact_sha256_hex,
        key: release.artifact_url_sha256_hex ?? "",
        size: release.size_bytes,
      });
      if (release.rollback_artifact_sha256_hex)
        rows.push({
          ...build,
          type: "Rollback",
          hash: release.rollback_artifact_sha256_hex,
          key: release.rollback_artifact_url_sha256_hex ?? "",
          size: release.rollback_size_bytes,
        });
    }
  }
  const columns: ConsoleDataGridColumn<Artifact>[] = [
    {
      id: "name",
      header: "Name",
      cell: (r) => r.name,
      searchValue: (r) => [r.name, r.id, r.key].join(" "),
      width: "grow",
    },
    {
      id: "type",
      header: "Kind",
      cell: (r) => r.type,
      searchValue: (r) => r.type,
      width: "fit",
    },
    {
      id: "state",
      header: "State",
      cell: (r) => r.state,
      searchValue: (r) => r.state,
      width: "fit",
    },
    {
      id: "size",
      header: "Size",
      cell: (r) => (r.size == null ? "–" : bytes(r.size)),
      sortValue: (r) => r.size ?? -1,
      width: "fit",
    },
    {
      id: "hash",
      header: "SHA-256",
      cell: (r) => <code>{r.hash.slice(0, 12)}</code>,
      searchValue: (r) => r.hash,
      width: "fit",
    },
    {
      id: "created",
      header: "Created",
      cell: (r) => <Time value={r.created} />,
      sortValue: (r) => r.created,
      width: "fit",
    },
  ];
  return (
    <>
      {!!issues.length && (
        <Notice tone="warn" title="Some artifacts could not be read">
          {issues.join(" ")}
        </Notice>
      )}
      <ConsoleDataGrid
        fill
        rows={rows}
        columns={columns}
        selectable={false}
        empty={
          <Empty
            title={
              jobs || backups
                ? "No recorded artifacts"
                : "Your account cannot read these artifacts"
            }
          />
        }
        title="Job artifacts"
        storageKey="vpsman.jobs.artifacts"
        itemLabel="artifacts"
        loading={!loaded}
        getRowId={(r) => r.type + ":" + r.id}
        defaultSorting={[{ id: "created", desc: true }]}
        rowsTruncated={
          (backups && dashboard.backupArtifactsTruncated) ||
          (jobs &&
            (dashboard.agentUpdateReleasesTruncated ||
              dashboard.fileTransferSources.length >= FLEET_DETAIL_LIMIT))
        }
        searchPlaceholder="Name, kind, ID, object key or hash"
        toolbarActions={<Button onClick={() => void refresh()}>Refresh</Button>}
        detailTitle={() => "Artifact"}
        renderExpandedRow={(row) => (
          <>
            <Facts
              items={[
                { label: row.type, value: row.name },
                {
                  label: "ID",
                  value: <CopyValue label="artifact ID" value={row.id} />,
                },
                {
                  label: "SHA-256",
                  value: <CopyValue label="file hash" value={row.hash} />,
                },
                !!row.key && {
                  label: ["Agent", "Rollback"].includes(row.type)
                    ? "URL hash"
                    : "Object key",
                  value: (
                    <CopyValue label="storage reference" value={row.key} />
                  ),
                },
              ]}
            />
            {row.link}
          </>
        )}
      />
    </>
  );
}
