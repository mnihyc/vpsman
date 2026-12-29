import { useMemo } from "react";
import { lastContactAt } from "../../agentDisplayState";
import { CountryFlag } from "../../components/CountryFlag";
import { useConsole } from "../../console/ConsoleContext";
import { buildTagDisplayOrder, sortTagsByDisplayOrder } from "../../tagDisplay";
import { formatUptime } from "../../telemetryMetrics";
import { Button } from "../../ui/controls";
import { CopyValue, Facts, Tag, Time, type Fact } from "../../ui/display";
import { Section } from "../../ui/page";
import { formatUptimeStartTime } from "../../utils";
import type { ServerRow } from "../serverRow";
import { coresText, rightsText } from "../serverWords";
import { useTaggedServers } from "../taggedServers";
import { useServerAccess } from "../useServerAccess";

/** Every tag, also those the list leaves out. A click finds its siblings. */
export function ServerTags({
  onEdit,
  tags,
}: {
  onEdit: () => void;
  tags: string[];
}) {
  const { dashboard } = useConsole();
  const { writeReason } = useServerAccess();
  const { open } = useTaggedServers();
  const order = useMemo(
    () => buildTagDisplayOrder(dashboard.tags),
    [dashboard.tags],
  );
  return (
    <Section
      actions={
        <Button
          className="srvMore"
          disabledReason={writeReason}
          onClick={onEdit}
          variant="link"
        >
          Edit
        </Button>
      }
      title="Tags"
    >
      {tags.length === 0 ? (
        <p className="muted">No tags yet.</p>
      ) : (
        <div className="srvTags">
          {sortTagsByDisplayOrder(tags, order).map((tag) => (
            <Tag key={tag} onClick={() => open(tag)}>
              {tag}
            </Tag>
          ))}
        </div>
      )}
    </Section>
  );
}

/** Facts the server has not reported are left out. */
function reported(
  label: string,
  value: string | null | undefined,
): Fact | null {
  return value ? { label, value } : null;
}

/** What the server is: where it stands, what it runs on, and since when. */
export function AboutServer({ row }: { row: ServerRow }) {
  const { preferences } = useConsole();
  const { metrics, server, system, uptime } = row;
  const contact = lastContactAt(server);
  const place = [row.country, row.region].filter(Boolean).join(", ");
  const hint = server.capabilities.unprivileged_hint;
  const uid = server.capabilities.effective_uid;
  const limited = server.capabilities.privilege_mode === "unprivileged";
  const { last_ip: address, registration_ip: firstAddress } = server;
  const movedFrom =
    firstAddress && firstAddress !== address ? firstAddress : null;
  return (
    <Section title="About">
      <Facts
        items={[
          place !== "" && {
            label: "Location",
            value: (
              <span className="srvPlace">
                {preferences.show_country_flags && (
                  <CountryFlag
                    country={row.country}
                    decorative
                    fallback="none"
                  />
                )}
                {place}
              </span>
            ),
          },
          reported("Provider", row.provider),
          reported("Plan", row.product),
          reported("Port speed", row.portSpeed?.display),
          uptime !== null && {
            label: "Uptime",
            value: (
              <span
                title={`Up since ${formatUptimeStartTime(uptime.observedAt, uptime.seconds)}`}
              >
                {formatUptime(uptime.seconds)}
              </span>
            ),
          },
          { label: "Last contact", value: <Time value={contact} /> },
          reported("System", system?.os_name),
          reported("Kernel", system?.kernel_release),
          reported(
            "CPU",
            system?.cpu_model &&
              [
                system.cpu_model,
                metrics.cores !== null && coresText(metrics.cores),
              ]
                .filter(Boolean)
                .join(", "),
          ),
          reported("Architecture", system?.architecture ?? server.arch),
          reported("Virtualization", system?.virtualization),
          movedFrom !== null && {
            label: "First address",
            value: <CopyValue label="first IP address" value={movedFrom} />,
          },
          {
            label: "Agent rights",
            value: (
              <>
                {rightsText(server)}
                {limited && uid != null && (
                  <span className="muted">, user {uid}</span>
                )}
                {limited && hint && <small className="srvHint">{hint}</small>}
              </>
            ),
          },
        ]}
      />
    </Section>
  );
}
