import { useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { TUNNEL_SIDES } from "../../tunnelEnds";
import type { AgentView, TunnelKind, TunnelPlanRecord } from "../../types";
import { CopyValue, Facts, Notice, Status, type Fact } from "../../ui/display";
import { Disclosure, Section } from "../../ui/page";
import { formatFullTime } from "../../utils";
import { describeTunnel } from "./describeTunnel";
import { managedByVpsman } from "./networkText";
import { useSettingNames } from "./useSettingNames";
import type { TunnelRow } from "./useTunnelRows";

/** All settings of a tunnel by what they are about. */
export function SettingGroups({
  groups,
}: {
  groups: ReturnType<typeof describeTunnel>;
}) {
  return groups.map((group) => (
    <div key={group.id}>
      <h3>{group.title}</h3>
      <Facts
        items={group.lines.map(({ label, value }) => ({ label, value }))}
      />
    </div>
  ));
}

/** What is set for this tunnel, in the words of the editor. */
export function TunnelSettings({ row }: { row: TunnelRow }) {
  const { agents } = useConsole();
  const { name } = useServers();
  const names = useSettingNames();
  const { edge, plan, update } = row;
  const groups = useMemo(
    () => describeTunnel(plan.input, names),
    [names, plan.input],
  );
  const drivers = managedByVpsman(plan) ? driverFacts(plan, agents, name) : [];
  return (
    <>
      {plan.plan.conflicts.length > 0 && (
        <div className="netNotices">
          <Notice title="These settings collide with others" tone="warn">
            {plan.plan.conflicts.join(" ")}
          </Notice>
        </div>
      )}
      <Section title="Settings">
        <div className="netSettings">
          <SettingGroups groups={groups} />
          {drivers.length > 0 && (
            <div>
              <h3>Support on the servers</h3>
              <Facts items={drivers} />
            </div>
          )}
        </div>
      </Section>
      <Section>
        <Disclosure label="Technical details">
          <Facts
            items={[
              {
                label: "Tunnel id",
                value: <CopyValue label="tunnel id" value={plan.id} />,
              },
              { label: "Revision", value: plan.revision },
              { label: "Created", value: formatFullTime(plan.created_at) },
              { label: "Changed", value: formatFullTime(plan.updated_at) },
              ...credentialFacts(plan, name),
              edge && {
                label: "Tunnel fingerprint",
                value: (
                  <CopyValue
                    label="tunnel fingerprint"
                    value={edge.topology_identity_hash}
                  />
                ),
              },
              edge && {
                label: "Reported by the kernel",
                value: `link ${edge.kernel_link_probe_state}, neighbor ${edge.kernel_neighbor_probe_state}, route ${edge.kernel_route_probe_state}`,
              },
              edge && {
                label: "Neighbor",
                value: edge.neighbor_state,
              },
              edge &&
                edge.runtime_reasons.length > 0 && {
                  label: "Reported reasons",
                  value: (
                    <span className="code">
                      {edge.runtime_reasons.join(", ")}
                    </span>
                  ),
                },
              update && {
                label: "Cost suggestion",
                value: (
                  <CopyValue
                    label="cost suggestion id"
                    value={update.recommendation_id}
                  />
                ),
              },
              ...TUNNEL_SIDES.map((side): Fact | false => {
                const hash = update?.[`${side}_adapter_definition_hash`];
                return hash
                  ? {
                      label: `Cost command on ${name(plan[`${side}_client_id`])}`,
                      value: <CopyValue label="command hash" value={hash} />,
                    }
                  : false;
              }),
            ]}
          />
        </Disclosure>
      </Section>
    </>
  );
}

function credentialFacts(
  plan: TunnelPlanRecord,
  name: (clientId: string) => string,
): Fact[] {
  const keys = plan.builtin_credentials;
  if (!keys) return [];
  return [
    {
      label: "Keys replaced",
      value:
        keys.generation <= 1 ? "Never" : `${keys.generation - 1} times`,
    },
    ...TUNNEL_SIDES.map((side) => {
      const value =
        keys.kind === "wireguard"
          ? keys[side].public_key_base64
          : keys[side].certificate_sha256_fingerprint;
      return {
        label: `${keys.kind === "wireguard" ? "Public key" : "Certificate"} of ${name(plan[`${side}_client_id`])}`,
        value: <CopyValue label="public key" value={value} />,
      };
    }),
  ];
}

const DRIVERS: Partial<
  Record<TunnelKind, { id: "iproute2" | "openvpn" | "wireguard"; label: string }>
> = {
  fou: { id: "iproute2", label: "iproute2" },
  gre: { id: "iproute2", label: "iproute2" },
  gre6: { id: "iproute2", label: "iproute2" },
  ipip: { id: "iproute2", label: "iproute2" },
  openvpn: { id: "openvpn", label: "OpenVPN" },
  sit: { id: "iproute2", label: "iproute2" },
  wireguard: { id: "wireguard", label: "WireGuard" },
};

/** Whether the program a tunnel type needs is installed on each server. */
function driverFacts(
  plan: { kind: TunnelKind; left_client_id: string; right_client_id: string },
  agents: readonly AgentView[],
  name: (clientId: string) => string,
): Fact[] {
  const driver = DRIVERS[plan.kind];
  if (!driver) return [];
  return TUNNEL_SIDES.map((side) => {
    const clientId = plan[`${side}_client_id`];
    const support = agents.find((agent) => agent.id === clientId)?.capabilities
      .builtin_tunnel_drivers?.[driver.id];
    return {
      label: name(clientId),
      value: !support ? (
        <span className="muted">{driver.label} not reported yet</span>
      ) : support.available ? (
        `${driver.label} ${support.version ?? "available"}`
      ) : (
        <Status tone="warn">
          {support.unavailable_reason || `${driver.label} is not available`}
        </Status>
      ),
    };
  });
}
