import { Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import {
  allowsBackup,
  allowsExclusion,
  literalIpFamily,
  POOL_STRATEGIES,
  upstreamError,
  type PoolDraft,
  type PortForwardPoolOptions,
  type UpstreamDraft,
} from "../../../portForwardPools";
import type { PortForwardProtocol } from "../../../types";
import { Button, Field, IconButton, Select, TextInput } from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { plural } from "../networkText";
import { distinctAddresses, groupedByName } from "./describeForward";
import { PoolLookupPanel } from "./PoolLookupPanel";
import { usePool, type PoolEditor } from "./usePool";

/** Several targets: their addresses and how connections are spread over them. */
export function PoolFields({
  draft,
  onChange,
  onChoosing,
  options,
  problem,
  protocol,
}: {
  draft: PoolDraft;
  onChange: (draft: PoolDraft) => void;
  onChoosing: (choosing: boolean) => void;
  options: PortForwardPoolOptions;
  /** What is still wrong with the list as a whole. */
  problem?: string;
  protocol: PortForwardProtocol;
}) {
  const pool = usePool({ draft, onChange, onChoosing, options, protocol });
  const backup = allowsBackup(draft, options);
  const excludes = allowsExclusion(draft, options);
  const hasBackup = draft.upstreams.some((row) => row.role === "backup");
  const strategies = options.strategies.filter(
    (strategy) => !hasBackup || options.backupStrategies.includes(strategy),
  );
  const fits = strategies.includes(draft.strategy);
  const indexOf = new Map(draft.upstreams.map((row, index) => [row.id, index]));
  return (
    <div className="netForm">
      <div aria-label="Addresses" className="netPool" role="group">
        <div
          aria-hidden
          className="netPoolRow netPoolHead"
          data-roles={backup || undefined}
        >
          <span>Address or name</span>
          <span>Port or range</span>
          <span>Weight</span>
          {backup && <span>Role</span>}
          <span>On</span>
          <span />
        </div>
        {groupedByName(draft.upstreams, (row) => row.hostname).map((group) => (
          <div
            className="netPoolGroup"
            data-named={group.hostname !== null || undefined}
            key={group.key}
          >
            {group.hostname && (
              <div className="netPoolName">
                <strong>{group.hostname}</strong>
                <span className="muted">
                  {plural(
                    distinctAddresses(group.rows.map((row) => row.address)),
                    "address",
                    "addresses",
                  )}
                </span>
                <IconButton
                  busy={
                    pool.lookup?.hostname === group.hostname &&
                    pool.lookup.busy
                  }
                  icon={RefreshCw}
                  label={`Look up ${group.hostname} again`}
                  onClick={() => pool.startLookup(group.rows[0])}
                  size="sm"
                />
                <IconButton
                  icon={Trash2}
                  label={`Remove ${group.hostname}`}
                  onClick={() =>
                    pool.removeRows(group.rows.map((row) => row.id))
                  }
                  size="sm"
                />
              </div>
            )}
            {group.hostname &&
              group.rows.some((row) => row.id === pool.lookup?.rowId) && (
                <PoolLookupPanel options={options} pool={pool} />
              )}
            {group.rows.map((row) => (
              <PoolRow
                backup={backup}
                excludes={excludes}
                index={indexOf.get(row.id) ?? 0}
                key={row.id}
                pool={pool}
                row={row}
              >
                {!group.hostname && pool.lookup?.rowId === row.id && (
                  <PoolLookupPanel options={options} pool={pool} />
                )}
              </PoolRow>
            ))}
          </div>
        ))}
      </div>
      <div className="netEditorLine">
        <Button icon={Plus} onClick={pool.addRow}>
          Add address
        </Button>
        {pool.notice && <span className="muted" role="status">{pool.notice}</span>}
      </div>
      {problem && (
        <span className="fieldError" id="forward-pool" role="alert" tabIndex={-1}>
          {problem}
        </span>
      )}
      <Field
        help="A range counts as one target per port, each with the weight of its row."
        hint={
          fits
            ? POOL_STRATEGIES[draft.strategy].hint
            : "Backups only work with round-robin and least connections."
        }
        label="Spread connections by"
      >
        <Select
          onChange={(event) =>
            onChange({
              ...draft,
              strategy: event.target.value as PoolDraft["strategy"],
            })
          }
          value={fits ? draft.strategy : ""}
        >
          {!fits && (
            <option disabled value="">
              Choose one
            </option>
          )}
          {strategies.map((strategy) => (
            <option key={strategy} value={strategy}>
              {POOL_STRATEGIES[strategy].label}
            </option>
          ))}
        </Select>
      </Field>
      {options.connections && (
        <ConnectionFields draft={draft} onChange={onChange} />
      )}
    </div>
  );
}

function PoolRow({
  backup,
  children,
  excludes,
  index,
  pool,
  row,
}: {
  backup: boolean;
  children?: React.ReactNode;
  excludes: boolean;
  index: number;
  pool: PoolEditor;
  row: UpstreamDraft;
}) {
  const number = index + 1;
  const isName = Boolean(row.address.trim()) && !literalIpFamily(row.address);
  const error = upstreamError(row, excludes);
  const change = (values: Partial<UpstreamDraft>) =>
    pool.changeRow(row.id, values);
  return (
    <div className="netPoolItem" data-off={!row.enabled || undefined}>
      <div className="netPoolRow" data-roles={backup || undefined}>
        <span className="netPoolCell" data-label="Address or name">
          {row.hostname ? (
            <span className="netPoolAddress">{row.address}</span>
          ) : (
            <TextInput
              aria-label={`Address ${number}`}
              autoComplete="off"
              onChange={(event) =>
                change({ address: event.target.value, hostname: null })
              }
              placeholder="10.0.0.5 or app.internal"
              spellCheck={false}
              value={row.address}
            />
          )}
        </span>
        <span className="netPoolCell" data-label="Port or range">
          <TextInput
            aria-label={`Ports of address ${number}`}
            onChange={(event) => change({ ports: event.target.value })}
            placeholder="8443"
            spellCheck={false}
            value={row.ports}
          />
        </span>
        <span className="netPoolCell" data-label="Weight">
          <TextInput
            aria-label={`Weight of address ${number}`}
            inputMode="numeric"
            onChange={(event) => change({ weight: event.target.value })}
            value={row.weight}
          />
        </span>
        {backup && (
          <span className="netPoolCell" data-label="Role">
            <Select
              aria-label={`Role of address ${number}`}
              onChange={(event) =>
                change({ role: event.target.value as UpstreamDraft["role"] })
              }
              value={row.role}
            >
              <option value="primary">Primary</option>
              <option value="backup">Backup</option>
            </Select>
          </span>
        )}
        <label className="netPoolCell netPoolOn" data-label="On">
          <input
            aria-label={`Use address ${number}`}
            checked={row.enabled}
            onChange={(event) => change({ enabled: event.target.checked })}
            type="checkbox"
          />
        </label>
        <IconButton
          icon={Trash2}
          label={`Remove address ${number}`}
          onClick={() => pool.removeRows([row.id])}
        />
      </div>
      {isName && !row.hostname && pool.lookup?.rowId !== row.id && (
        <div className="netEditorLine">
          <Button
            icon={Search}
            onClick={() => pool.startLookup(row)}
            size="sm"
          >
            Look up {row.address.trim()}
          </Button>
          <span className="muted">Then choose its addresses.</span>
        </div>
      )}
      {error && row.address.trim() && !isName && (
        <span className="fieldError" role="alert">
          {error}
        </span>
      )}
      {children}
      {excludes && <FailureFields change={change} row={row} />}
    </div>
  );
}

const FAILURE_WORDS = {
  default: "Decided by the script",
  off: "Never leave it out",
  temporary: "Leave it out for a while",
} as const;

function FailureFields({
  change,
  row,
}: {
  change: (values: Partial<UpstreamDraft>) => void;
  row: UpstreamDraft;
}) {
  return (
    <Disclosure
      label="When it fails"
      summary={
        row.failureMode === "temporary"
          ? `After ${row.threshold} ${row.threshold === "1" ? "failure" : "failures"}, left out for ${row.window} s`
          : FAILURE_WORDS[row.failureMode].toLowerCase()
      }
    >
      <div className="netEditorQuad">
        <Field label={`If ${row.address} fails`}>
          <Select
            onChange={(event) =>
              change({
                failureMode: event.target.value as UpstreamDraft["failureMode"],
              })
            }
            value={row.failureMode}
          >
            {Object.entries(FAILURE_WORDS).map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {row.failureMode === "temporary" && (
          <>
            <Field
              help="Counted for each port on its own, within the time beside it."
              label="After"
            >
              <TextInput
                inputMode="numeric"
                onChange={(event) => change({ threshold: event.target.value })}
                unit="failures"
                value={row.threshold}
              />
            </Field>
            <Field
              help="Failures are counted within this time, and the target is left out for as long. Then it is tried again."
              label="Within and for"
            >
              <TextInput
                inputMode="numeric"
                onChange={(event) => change({ window: event.target.value })}
                unit="s"
                value={row.window}
              />
            </Field>
          </>
        )}
      </div>
    </Disclosure>
  );
}

const RETRY_WORDS = {
  connect_failure: "Try another address",
  default: "Decided by the script",
  off: "Give up",
} as const;

/** How the script connects to a target. Only scripts that forward TCP can. */
function ConnectionFields({
  draft,
  onChange,
}: {
  draft: PoolDraft;
  onChange: (draft: PoolDraft) => void;
}) {
  const change = (values: Partial<PoolDraft>) =>
    onChange({ ...draft, ...values });
  return (
    <Disclosure
      label="Connections"
      summary={
        [
          draft.connectTimeout && `${draft.connectTimeout} s to connect`,
          draft.retryMode !== "default" &&
            RETRY_WORDS[draft.retryMode].toLowerCase(),
        ]
          .filter(Boolean)
          .join(", ") || "decided by the script"
      }
    >
      <div className="netEditorQuad">
        <Field
          help="For each attempt, also when there is no second one. An open connection is not limited."
          label="Connect within"
          optional
        >
          <TextInput
            inputMode="numeric"
            onChange={(event) => change({ connectTimeout: event.target.value })}
            placeholder="Script decides"
            unit="s"
            value={draft.connectTimeout}
          />
        </Field>
        <Field label="When connecting fails">
          <Select
            onChange={(event) =>
              change({
                retryMode: event.target.value as PoolDraft["retryMode"],
              })
            }
            value={draft.retryMode}
          >
            {Object.entries(RETRY_WORDS).map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {draft.retryMode === "connect_failure" && (
          <>
            <Field help="Including the first one." label="Attempts" optional>
              <TextInput
                inputMode="numeric"
                onChange={(event) =>
                  change({ maxAttempts: event.target.value })
                }
                placeholder="Script decides"
                value={draft.maxAttempts}
              />
            </Field>
            <Field
              help="After this time no new attempt starts. One that is running may still finish."
              label="Keep trying for"
              optional
            >
              <TextInput
                inputMode="numeric"
                onChange={(event) =>
                  change({ retryBudget: event.target.value })
                }
                placeholder="Script decides"
                unit="s"
                value={draft.retryBudget}
              />
            </Field>
          </>
        )}
      </div>
    </Disclosure>
  );
}
