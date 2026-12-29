import { Ellipsis } from "lucide-react";
import { useEffect } from "react";
import { ServerChoiceText } from "../../components/ServerChoiceText";
import { useConsole } from "../../console/ConsoleContext";
import { ServerLink } from "../../console/navigation";
import {
  shareStatus,
  visibilityLabels,
  type ShareStatus,
} from "../../monitoring/shares";
import type { SharedPagesData } from "../../monitoring/useSharedPages";
import type { MonitoringShareView } from "../../types";
import { Button, IconButton, Menu, Tooltip } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  relativeTime,
  Status,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { formatTime } from "../../utils";
import { useOperatorName } from "../alerts/useCurrentAlerts";
import {
  serverCount,
  ServersOutdated,
} from "./ServerChanges";
import type { ShareActions } from "./useShareActions";
import type { ShareLinks } from "./useShareLinks";

/** One shared page: who can see what, until when, and who looked. */
export function SharedPageSheet({
  actions,
  data,
  id,
  links,
  onClose,
  onEdit,
  onShareAgain,
  reason,
}: {
  actions: ShareActions;
  data: SharedPagesData;
  /** Null keeps the sheet closed. */
  id: string | null;
  links: ShareLinks;
  onClose: () => void;
  onEdit: (share: MonitoringShareView) => void;
  onShareAgain: (share: MonitoringShareView) => void;
  /** Why nothing may be changed. */
  reason: string | null;
}) {
  const share = data.shares.find((candidate) => candidate.id === id) ?? null;
  const status = share && shareStatus(share);
  return (
    <Sheet
      actions={
        share &&
        status === "active" && (
          <Menu
            items={[
              {
                disabledReason: reason,
                label: "Edit",
                onSelect: () => onEdit(share),
              },
              {
                disabledReason: reason,
                label: "Extend",
                onSelect: () => actions.extend([share]),
              },
              {
                disabledReason: reason,
                label: "Revoke",
                onSelect: () => actions.revoke([share]),
                separatorBefore: true,
                tone: "danger",
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      description={share && serverCount(share.target_count)}
      footer={
        share &&
        (status === "active" ? (
          <>
            <span data-align="start">
              <Button disabledReason={reason} onClick={() => onEdit(share)}>
                Edit
              </Button>
            </span>
            <Tooltip content="Counts as a visit">
              <Button disabledReason={reason} onClick={() => links.open(share)}>
                Open page
              </Button>
            </Tooltip>
            <Button
              busy={links.busyId === share.id}
              disabledReason={reason}
              onClick={() => links.copy(share)}
              variant="primary"
            >
              Copy link
            </Button>
          </>
        ) : (
          <Button
            disabledReason={reason}
            onClick={() => onShareAgain(share)}
            variant="primary"
          >
            Share again
          </Button>
        ))
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={share?.name ?? "Shared page"}
    >
      {share && status ? (
        <SharedPageDetail
          actions={actions}
          reason={reason}
          share={share}
          status={status}
        />
      ) : data.loadedAt !== null ? (
        <Empty
          actions={<Button onClick={onClose}>Show all shared pages</Button>}
          title="This shared page does not exist"
        />
      ) : (
        <LoadingRows label="Loading the shared page" rows={5} />
      )}
    </Sheet>
  );
}

function SharedPageDetail({
  actions,
  reason,
  share,
  status,
}: {
  actions: ShareActions;
  reason: string | null;
  share: MonitoringShareView;
  status: ShareStatus;
}) {
  const { dashboard, permissions } = useConsole();
  const operatorName = useOperatorName();
  const creator = operatorName(share.created_by);
  const { loadTeam } = dashboard;
  const unknownCreator =
    permissions.admin && share.created_by !== null && creator === null;
  useEffect(() => {
    if (unknownCreator) void loadTeam();
    // Once per page that is opened, whether or not the name turns up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share.id]);

  return (
    <div className="stack">
      {status === "active" &&
        share.target_update_evidence_available &&
        share.target_update_available && (
          <ServersOutdated
            onReview={() => actions.updateServers([share])}
            reason={reason}
          />
        )}
      <Facts
        items={[
          {
            label: "Link",
            value: <LinkState share={share} status={status} />,
          },
          {
            label: "Visits",
            value:
              share.visitor_count === 0 ? (
                "Nobody has opened it yet"
              ) : (
                <>
                  {share.visitor_count === 1
                    ? "1 visitor"
                    : `${share.visitor_count.toLocaleString("en")} visitors`}
                  , last <Time value={share.last_visited_at} />
                  <span className="monAside">
                    first <Time value={share.first_visited_at} />
                  </span>
                </>
              ),
          },
          {
            label: "Created",
            value: (
              <>
                <Time value={share.created_at} />
                {creator && ` by ${creator}`}
              </>
            ),
          },
        ]}
      />
      <section aria-label="Visitors see" className="monPart">
        <h3>Visitors see</h3>
        <SeenList share={share} />
      </section>
      <section aria-label="Servers" className="monPart">
        <h3>Servers</h3>
        <p className="muted">
          <ServerChoiceText expression={share.selector_expression} />
          {status === "active" &&
            !share.target_update_evidence_available &&
            ". Cannot check whether others match now."}
        </p>
        <ul className="monServers">
          {share.target_client_ids.map((id) => (
            <li key={id}>
              <ServerLink id={id} />
            </li>
          ))}
        </ul>
      </section>
      <Disclosure label="Technical details">
        <Facts
          items={[
            {
              label: "Page id",
              value: <CopyValue label="page id" value={share.id} />,
            },
            {
              label: "Selector",
              value: (
                <CopyValue label="selector" value={share.selector_expression} />
              ),
            },
            share.created_by !== null && {
              label: "Created by",
              value: <CopyValue label="operator id" value={share.created_by} />,
            },
            { label: "Changed", value: <Time value={share.updated_at} /> },
          ]}
        />
      </Disclosure>
    </div>
  );
}

function LinkState({
  share,
  status,
}: {
  share: MonitoringShareView;
  status: ShareStatus;
}) {
  if (status === "revoked") {
    return (
      <>
        <Status tone="off">Revoked</Status>
        {share.revoked_at && (
          <span className="monAside">{formatTime(share.revoked_at)}</span>
        )}
      </>
    );
  }
  return (
    <>
      <Status tone={status === "active" ? "ok" : "off"}>
        {status === "active" ? "Works" : "Expired"}
      </Status>
      <span className="monAside">
        {status === "active"
          ? `until ${formatTime(share.expires_at)}, ${relativeTime(share.expires_at)}`
          : formatTime(share.expires_at)}
      </span>
    </>
  );
}

/** What is on the page, and what is not. */
function SeenList({ share }: { share: MonitoringShareView }) {
  const { hidden, shown } = visibilityLabels(share.visibility);
  return (
    <>
      <p>{["Names and whether they are online", ...shown].join(" · ")}</p>
      {hidden.length > 0 && (
        <p className="muted">Not shown: {hidden.join(" · ")}</p>
      )}
    </>
  );
}
