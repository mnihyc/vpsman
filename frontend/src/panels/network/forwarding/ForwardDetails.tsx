import { Ellipsis, Pencil, Power, PowerOff } from "lucide-react";
import { useState } from "react";
import { ConfirmationPrompt } from "../../../components/ConfirmationPrompt";
import {
  RouteLink,
  ServerLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { errorText } from "../../../errorText";
import {
  capabilityText,
  familyLabel,
  FORWARD_MODES,
} from "../../../portForwardStatus";
import type { PortForwardRuleRecord } from "../../../types";
import {
  Button,
  Field,
  IconButton,
  Menu,
  TextInput,
} from "../../../ui/controls";
import { CopyValue, Facts, Notice, Status, Time } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import { formatFullTime } from "../../../utils";
import { useNetworkAccess } from "../useNetworkAccess";
import { useSettingNames } from "../useSettingNames";
import { connectionCount, forwardLines } from "./describeForward";
import type { ForwardActions } from "./forwardActions";
import { PoolDetails } from "./PoolDetails";
import type { ForwardRow } from "./useForwardRows";

/** Everything about one rule, over the list. */
export function ForwardDetails({
  actions,
  onClose,
  row,
}: {
  actions: ForwardActions;
  onClose: () => void;
  row: ForwardRow;
}) {
  const { go } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const { rule, status } = row;
  const removing = Boolean(rule.deleted_at);
  const open = (tab: "copy" | "edit") =>
    go("Network", "port_forwards", { item: rule.id, tab });
  return (
    <Sheet
      actions={
        !removing && (
          <Menu
            items={[
              {
                disabledReason: writeReason,
                label: "Duplicate",
                onSelect: () => open("copy"),
              },
              {
                disabledReason: writeReason,
                label: "Send again",
                onSelect: () => void actions.run("reapply", [rule]),
              },
              {
                disabledReason: writeReason,
                label: "Delete rule",
                onSelect: () => void actions.run("delete", [rule]),
                separatorBefore: true,
                tone: "danger",
              },
            ]}
            label={`More actions for ${rule.name}`}
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      footer={
        !removing && (
          <>
            <Button
              disabledReason={writeReason}
              icon={rule.enabled ? PowerOff : Power}
              onClick={() =>
                void actions.run(rule.enabled ? "disable" : "enable", [rule])
              }
            >
              {rule.enabled ? "Turn off" : "Turn on"}
            </Button>
            <Button
              disabledReason={writeReason}
              icon={Pencil}
              onClick={() => open("edit")}
              variant="primary"
            >
              Edit
            </Button>
          </>
        )
      }
      onClose={onClose}
      open
      size="lg"
      title={rule.name}
    >
      <div className="netForm">
        <RuleNotice actions={actions} row={row} />
        <RuleFacts row={row} />
        {rule.pool && (
          <PoolDetails
            mode={rule.mode}
            observations={rule.upstream_observations ?? []}
            pool={rule.pool}
          />
        )}
        <Disclosure label="Technical details">
          <TechnicalFacts rule={rule} />
        </Disclosure>
      </div>
      <span className="srOnly" role="status">
        {status.label}
      </span>
    </Sheet>
  );
}

function RuleNotice({
  actions,
  row: { rule, status },
}: {
  actions: ForwardActions;
  row: ForwardRow;
}) {
  const { forgetReason, writeReason } = useNetworkAccess();
  const [forgetting, setForgetting] = useState(false);
  if (status.group === "removing") {
    return (
      <>
        <Notice
          action={
            <Button
              disabledReason={forgetReason}
              onClick={() => setForgetting(true)}
              size="sm"
            >
              Forget rule
            </Button>
          }
          title={status.label}
          tone={status.tone === "warn" ? "warn" : "info"}
        >
          {status.detail}
        </Notice>
        {forgetting && (
          <ForgetDialog
            actions={actions}
            onClose={() => setForgetting(false)}
            rule={rule}
          />
        )}
      </>
    );
  }
  if (status.group !== "problem") return null;
  return (
    <Notice
      action={
        status.reapply && (
          <Button
            disabledReason={writeReason}
            onClick={() => void actions.run("reapply", [rule])}
            size="sm"
          >
            Send again
          </Button>
        )
      }
      title={status.label}
      tone={status.tone === "bad" ? "bad" : "warn"}
    >
      {status.detail}
    </Notice>
  );
}

/** Only for a server that never comes back, so it needs a reason on record. */
function ForgetDialog({
  actions,
  onClose,
  rule,
}: {
  actions: ForwardActions;
  onClose: () => void;
  rule: PortForwardRuleRecord;
}) {
  const { name } = useServers();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function forget() {
    setBusy(true);
    setError(null);
    try {
      await actions.forget(rule, reason.trim());
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConfirmationPrompt
      confirmDisabled={!reason.trim()}
      confirmLabel="Forget rule"
      detail={`The rule leaves the list without proof that ${name(rule.client_id)} stopped forwarding. Only do this for a server that never comes back.`}
      error={error}
      onCancel={onClose}
      onConfirm={() => void forget()}
      open
      pending={busy}
      title={`Forget ${rule.name}?`}
      tone="danger"
    >
      <Field
        hint="Kept in Activity"
        label="Why does the server not come back?"
      >
        <TextInput
          maxLength={512}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Server was canceled"
          value={reason}
        />
      </Field>
    </ConfirmationPrompt>
  );
}

function RuleFacts({ row: { rule, status } }: { row: ForwardRow }) {
  const names = useSettingNames();
  const lines = forwardLines(
    { ...rule, pool: rule.pool ?? null },
    // The rule brings the name along, so it is right before the adapters load.
    {
      ...names,
      adapter: (id) => rule.adapter_definition_name ?? names.adapter(id),
    },
  );
  const count = connectionCount(rule);
  return (
    <Facts
      items={[
        // The notice above says it already, with what to do about it.
        !["problem", "removing"].includes(status.group) && {
          label: "Status",
          value: (
            <>
              <Status pulse={status.busy} tone={status.tone}>
                {status.label}
              </Status>
              {status.detail && (
                <span className="netFactNote">{status.detail}</span>
              )}
            </>
          ),
        },
        ...lines
          // The name is the title, and a list of addresses has its own table.
          .filter(
            (line) =>
              line.id !== "name" && !(line.id === "target" && rule.pool),
          )
          .map((line) => ({
            label: line.label,
            value:
              line.id === "server" ? (
                <ServerLink id={rule.client_id} />
              ) : line.id === "script" && rule.adapter_definition_id ? (
                <RouteLink
                  item={rule.adapter_definition_id}
                  subpage="adapters"
                  view="Network"
                >
                  {line.value}
                </RouteLink>
              ) : (
                <span className="netMultiline">{line.value}</span>
              ),
          })),
        count !== null && {
          label: "Connections",
          value: `${count} new since the server applied its rules last`,
        },
        { label: "Changed", value: formatFullTime(rule.updated_at) },
      ]}
    />
  );
}

function TechnicalFacts({ rule }: { rule: PortForwardRuleRecord }) {
  const { byId } = useServers();
  const native = rule.mode !== "custom_adapter";
  const report = byId.get(rule.client_id)?.capabilities.port_forwarding;
  const capability = capabilityText(report);
  const hash = (label: string, value: string | null | undefined) => ({
    label,
    value: value ? <CopyValue label={label} value={value} /> : "Not reported",
  });
  return (
    <Facts
      items={[
        { label: "Rule type", value: FORWARD_MODES[rule.mode].hint },
        native && {
          label: "Forwarding on this server",
          value: [capability.label, report?.nft_version, capability.detail]
            .filter(Boolean)
            .join(", "),
        },
        rule.mode === "dnat" && {
          label: `${familyLabel(rule.address_family)} forwarding`,
          value:
            rule.forwarding_enabled === true
              ? "On"
              : rule.forwarding_enabled === false
                ? "Off in the system settings of the server"
                : "Not reported",
        },
        {
          label: "Last report",
          value: rule.runtime_observed_unix ? (
            <Time
              value={new Date(rule.runtime_observed_unix * 1_000).toISOString()}
            />
          ) : (
            "None yet"
          ),
        },
        {
          label: "Rule id",
          value: <CopyValue label="rule id" value={rule.id} />,
        },
        { label: "Revision", value: String(rule.revision) },
        hash("Settings wanted here", rule.desired_hash),
        hash("Settings the agent has", rule.agent_desired_hash),
        native && hash("Rules found on the server", rule.observed_hash),
      ]}
    />
  );
}
