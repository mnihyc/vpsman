import { RefreshCw } from "lucide-react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { RouteButton, ServerLink } from "../../console/navigation";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import { useListMemory, useTableMemory } from "../../listMemory";
import { useByteCountFormatter } from "../../panelDisplay";
import { Button, IconButton, ToolbarSelect } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  Notice,
  Time,
  useCopy,
} from "../../ui/display";
import { PageSummary } from "../../ui/page";
import { hasPermission } from "../access/permissions";

type Artifact = {
  id: string;
  kind: "Backup" | "Saved file" | "Agent" | "Rollback";
  client_id: string | null;
  backup_id: string | null;
  name: string;
  state: string;
  size_bytes: number | null;
  sha256_hex: string;
  object_key: string | null;
  url_hash: string | null;
  created_at: string;
};

export function ArtifactInventory() {
  const { dashboard } = useConsole();
  const scopes = dashboard.operator?.scopes ?? [];
  const kinds = [
    ...(hasPermission(scopes, "backups:read") ? ["Backup"] : []),
    ...(hasPermission(scopes, "jobs:read") ? ["Saved file"] : []),
    ...(hasPermission(scopes, "config:read") ? ["Agent", "Rollback"] : []),
  ];
  if (!kinds.length)
    return <Empty title="Your account may not read these artifacts" />;
  return <Inventory kinds={kinds} />;
}

function Inventory({ kinds }: { kinds: string[] }) {
  const { scope } = useConsole();
  const [picked, setPicked] = useListMemory("artifacts:kind", "");
  const table = useTableMemory("artifacts");
  const kind = kinds.includes(picked) ? picked : "";
  const bytes = useByteCountFormatter();
  const [, copy] = useCopy();
  const { rows, remote, refresh } = useEvidenceSearch<Artifact>(
    "/api/v1/job-artifacts/search",
    "Search all retained artifacts. Try size > 1048576 && created >= now-7d or hash = abc*.",
    kind ? `type = "${kind}"` : null,
  );
  const columns: ConsoleDataGridColumn<Artifact>[] = [
    {
      id: "name",
      header: "Name",
      cell: (r) => r.name,
      sortValue: (r) => r.name,
      width: "grow",
    },
    {
      id: "type",
      header: "Kind",
      cell: (r) => r.kind,
      sortValue: (r) => r.kind,
      width: "fit",
    },
    {
      id: "state",
      header: "State",
      cell: (r) => stateLabel(r.state),
      sortValue: (r) => r.state,
      width: "fit",
      mobileState: true,
    },
    {
      id: "size",
      header: "Size",
      cell: (r) => (r.size_bytes == null ? "–" : bytes(r.size_bytes)),
      sortValue: (r) => r.size_bytes ?? -1,
      width: "fit",
    },
    {
      id: "hash",
      header: "SHA-256",
      cell: (r) => <code>{r.sha256_hex.slice(0, 12)}</code>,
      sortValue: (r) => r.sha256_hex,
      width: "fit",
    },
    {
      id: "created",
      header: "Created",
      cell: (r) => <Time value={r.created_at} />,
      sortValue: (r) => r.created_at,
      width: "fit",
    },
  ];
  return (
    <>
      <PageSummary>
        {scope.active
          ? "Backups follow the fleet filter. Saved files and builds are shared across the fleet."
          : "All retained artifacts"}
      </PageSummary>
      {remote.error && !remote.queryError && (
        <Notice
          tone="bad"
          action={<Button onClick={refresh}>Try again</Button>}
        >
          {remote.error}
        </Notice>
      )}
      <ConsoleDataGrid
        {...table}
        actions={[
          {
            disabled: (chosen) => chosen.every((r) => !r.object_key),
            label: "Copy paths in storage",
            onSelect: (chosen) =>
              void copy(chosen.flatMap((r) => r.object_key ?? []).join("\n")),
          },
          {
            label: "Copy SHA-256",
            onSelect: (chosen) =>
              void copy(chosen.map((r) => r.sha256_hex).join("\n")),
          },
          {
            label: "Copy IDs",
            onSelect: (chosen) => void copy(chosen.map((r) => r.id).join("\n")),
          },
        ]}
        fill
        title="Job artifacts"
        itemLabel="artifacts"
        rows={rows}
        columns={columns}
        remote={remote}
        getRowId={(r) => r.kind + ":" + r.id}
        defaultSorting={[{ id: "created", desc: true }]}
        storageKey="vpsman.jobs.artifacts"
        empty={
          <Empty
            title={kind ? "No matching artifacts" : "No recorded artifacts"}
          />
        }
        searchPlaceholder="Name, kind, ID, object key or hash"
        toolbarActions={
          <>
            <ToolbarSelect
              idle=""
              label="Kind"
              onChange={setPicked}
              options={[
                { label: "Any", value: "" },
                ...kinds.map((value) => ({ label: value, value })),
              ]}
              value={kind}
            />
            <IconButton
              busy={remote.loading}
              icon={RefreshCw}
              label="Refresh"
              onClick={refresh}
            />
          </>
        }
        detailTitle={() => "Artifact"}
        renderExpandedRow={(row) => (
          <div className="stack">
            <Facts
              items={[
                { label: row.kind, value: row.name },
                row.client_id
                  ? {
                      label: "Server",
                      value: <ServerLink id={row.client_id} />,
                    }
                  : null,
                { label: "State", value: stateLabel(row.state) },
                {
                  label: "Size",
                  value:
                    row.size_bytes == null
                      ? "Not reported"
                      : bytes(row.size_bytes),
                },
                { label: "Created", value: <Time value={row.created_at} /> },
                {
                  label: "ID",
                  value: <CopyValue label="artifact ID" value={row.id} />,
                },
                {
                  label: "SHA-256",
                  value: <CopyValue label="file hash" value={row.sha256_hex} />,
                },
                row.object_key
                  ? {
                      label: "Object key",
                      value: (
                        <CopyValue
                          label="storage reference"
                          value={row.object_key}
                        />
                      ),
                    }
                  : null,
                row.url_hash
                  ? {
                      label: "URL hash",
                      value: (
                        <CopyValue
                          label="storage reference"
                          value={row.url_hash}
                        />
                      ),
                    }
                  : null,
              ]}
            />
            <div className="btnRow">
              <ArtifactActions row={row} />
            </div>
          </div>
        )}
      />
    </>
  );
}

function ArtifactActions({ row }: { row: Artifact }) {
  if (row.kind === "Backup") {
    if (!row.backup_id)
      return (
        <p className="muted">
          No matching backup request is retained. The file cannot be downloaded
          or restored from this record.
        </p>
      );
    return (
      <>
        <RouteButton view="Backups" subpage="requests" item={row.backup_id}>
          Open backup
        </RouteButton>
        {row.state === "active" && (
          <RouteButton view="Backups" subpage="restore" item={row.backup_id}>
            Restore
          </RouteButton>
        )}
      </>
    );
  }
  if (row.kind === "Saved file")
    return (
      <RouteButton
        view="Remote Operations"
        subpage="transfers"
        tab={"saved:" + row.id}
      >
        Open saved file
      </RouteButton>
    );
  return (
    <RouteButton view="Automation" subpage="agent_updates" tab={row.id}>
      Open build
    </RouteButton>
  );
}

function stateLabel(value: string) {
  if (value === "published_external") return "Registered";
  if (value === "missing") return "Unavailable";
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}
