import type { PortForwardPoolOptions } from "../../../portForwardPools";
import { Button, Checkbox, Field, Select } from "../../../ui/controls";
import { LoadingRows, Notice } from "../../../ui/display";
import { plural } from "../networkText";
import type { PoolCandidate, PoolEditor } from "./usePool";

const FAMILY = { ipv4: "IPv4", ipv6: "IPv6" } as const;

/** Chooses which addresses behind a name become targets. */
export function PoolLookupPanel({
  options,
  pool,
}: {
  options: PortForwardPoolOptions;
  pool: PoolEditor;
}) {
  const { changeLookup, isTaken, lookup, lookupRows, shownCandidates } = pool;
  if (!lookup) return null;
  const families = [...new Set(lookup.candidates.map(({ family }) => family))];
  const picks = (candidate: PoolCandidate) =>
    lookup.selected.includes(candidate.address);
  const conflict = shownCandidates.some(
    (candidate) => picks(candidate) && isTaken(candidate),
  );
  const addsNew = shownCandidates.some(
    (candidate) => !candidate.known && picks(candidate),
  );
  // Rows of one name may differ, so a new address needs a model.
  const settings = new Set(
    lookupRows.map(({ address: _a, hostname: _h, id: _i, ...rest }) =>
      JSON.stringify(rest),
    ),
  );
  return (
    <div
      aria-label={`Addresses of ${lookup.hostname}`}
      className="netLookup"
      role="group"
    >
      {lookup.busy ? (
        <LoadingRows label={`Looking up ${lookup.hostname}`} rows={2} />
      ) : lookup.error ? (
        <Notice title={`${lookup.hostname} was not found`} tone="bad">
          {lookup.error}
        </Notice>
      ) : (
        <>
          {!options.mixedFamilies && families.length > 1 && (
            <Field
              hint="One rule sends to either IPv4 or IPv6 addresses."
              label="Kind of address"
            >
              <Select
                disabled={lookup.candidates.some((candidate) => candidate.known)}
                onChange={(event) =>
                  changeLookup({
                    family: event.target.value as "ipv4" | "ipv6",
                    selected: [],
                  })
                }
                value={lookup.family}
              >
                {families.map((family) => (
                  <option key={family} value={family}>
                    {FAMILY[family]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {shownCandidates.length === 0 && (
            <p className="muted">
              The name has no address that fits. The list stays as it is.
            </p>
          )}
          <div className="netLookupList">
            {shownCandidates.map((candidate) => {
              const taken = isTaken(candidate);
              return (
                <Checkbox
                  checked={picks(candidate)}
                  disabled={taken && !picks(candidate)}
                  hint={
                    candidate.known
                      ? candidate.returned
                        ? "In the list"
                        : "In the list, but no longer part of the answer"
                      : taken
                        ? "Another row already uses it with this port"
                        : undefined
                  }
                  key={candidate.address}
                  label={candidate.address}
                  onChange={(checked) =>
                    changeLookup({
                      selected: checked
                        ? [...lookup.selected, candidate.address]
                        : lookup.selected.filter(
                            (address) => address !== candidate.address,
                          ),
                    })
                  }
                />
              );
            })}
          </div>
          {addsNew && settings.size > 1 && (
            <Field
              help="Port, weight, role and what happens on failure. You can change each new row afterwards."
              label="New addresses take their settings from"
            >
              <Select
                onChange={(event) =>
                  changeLookup({ templateId: event.target.value })
                }
                value={lookup.templateId}
              >
                {lookupRows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {`${row.address}, ${row.ports.includes("-") ? "ports" : "port"} ${row.ports}, weight ${row.weight}${row.role === "backup" ? ", backup" : ""}${row.enabled ? "" : ", off"}`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {lookup.truncated && (
            <p className="muted" role="status">
              The name has more addresses than are shown here.
            </p>
          )}
          {conflict && (
            <span className="fieldError" role="alert">
              A chosen address is already in the list with this port.
            </span>
          )}
        </>
      )}
      <div className="btnRow">
        {!lookup.busy && !lookup.error && shownCandidates.length > 0 && (
          <>
            <Button
              disabledReason={
                lookup.selected.length === 0
                  ? "Choose at least one address"
                  : conflict
                    ? "A chosen address is already in the list"
                    : null
              }
              onClick={pool.applyLookup}
              size="sm"
              variant="primary"
            >
              Use{" "}
              {plural(Math.max(1, lookup.selected.length), "address", "addresses")}
            </Button>
            <Button
              onClick={() =>
                changeLookup({
                  selected: shownCandidates
                    .filter((candidate) => !isTaken(candidate))
                    .map((candidate) => candidate.address),
                })
              }
              size="sm"
            >
              Choose all
            </Button>
          </>
        )}
        <Button onClick={pool.cancelLookup} size="sm" variant="quiet">
          Cancel
        </Button>
      </div>
    </div>
  );
}
