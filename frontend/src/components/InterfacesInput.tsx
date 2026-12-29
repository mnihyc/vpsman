import { useMemo } from "react";
import { useConsole } from "../console/ConsoleContext";
import { useParts } from "../hooks/useParts";
import {
  interfacesIn,
  readInterfaces,
  withInterfaces,
  writeInterfaces,
  type ChosenInterface,
  type Direction,
  type InterfaceMode,
} from "../interfaceChoice";
import {
  networkInterfaceEligibilityOf,
  networkInterfaceIsEligible,
} from "../networkRateSelection";
import { Checkbox, Select, TextInput } from "../ui/controls";

/**
 * - `any`: names of interfaces and tunnels, or how they start
 * - `counted`: also which direction counts; tunnels say that they are one
 * - `host`: interfaces of the server itself only
 */
type InterfaceKind = "any" | "counted" | "host";

const DIRECTIONS: ReadonlyArray<{ label: string; value: Direction }> = [
  { label: "Received and sent", value: "total" },
  { label: "Received only", value: "rx" },
  { label: "Sent only", value: "tx" },
  { label: "The larger of both", value: "tx/rx" },
];

const TUNNEL = "tunnel:";
const NAMES = new Intl.Collator(undefined, { numeric: true });

/** One of a few standing answers, or a list of the interfaces that are there. */
export function InterfacesInput({
  clientId,
  kind,
  label,
  modes,
  onChange,
  used,
  value,
  ...first
}: {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
  autoFocus?: boolean;
  /** Whose interfaces are offered. Without it, those of all servers. */
  clientId?: string;
  id?: string;
  kind: InterfaceKind;
  label: string;
  /** What can be chosen besides a list. */
  modes: ReadonlyArray<{ label: string; value: InterfaceMode }>;
  onChange: (text: string) => void;
  /** What "Interfaces to use" says, or null when that is not known here. */
  used: string | null;
  value: string;
}) {
  const [{ chosen, mode, names, typed }, change] = useParts(
    { onChange, value },
    readInterfaces,
    writeInterfaces,
  );
  const reported = useReportedInterfaces(kind, clientId, used);
  const listed = [...new Set([...reported, ...names])];

  function choose(added: readonly ChosenInterface[]) {
    change({
      chosen: withInterfaces(chosen, added),
      names: [...new Set([...names, ...added.map((entry) => entry.name)])],
      typed: "",
    });
  }

  return (
    <span className="valueParts" data-stacked="true">
      <Select
        {...first}
        onChange={(event) =>
          change({ mode: event.target.value as InterfaceMode })
        }
        options={[...modes, { label: "Only these", value: "only" }]}
        value={mode}
      />
      {mode === "only" && (
        <span
          aria-label={`${label}, which ones`}
          className="valuePicks"
          role="group"
        >
          {listed.map((id) => {
            const entry = chosen.find((candidate) => candidate.name === id);
            const shown = id.replace(TUNNEL, "");
            return (
              <span key={id}>
                <Checkbox
                  checked={Boolean(entry)}
                  label={
                    <>
                      {shown}
                      {id !== shown && <span className="muted"> tunnel</span>}
                    </>
                  }
                  onChange={(on) =>
                    on
                      ? choose([{ direction: "total", name: id }])
                      : change({
                          chosen: chosen.filter((item) => item !== entry),
                        })
                  }
                />
                {entry && kind === "counted" && (
                  <Select
                    aria-label={`${shown}, what counts`}
                    controlSize="sm"
                    onChange={(event) => {
                      const direction = event.target.value as Direction;
                      change({
                        chosen: chosen.map((item) =>
                          item === entry ? { ...item, direction } : item,
                        ),
                      });
                    }}
                    options={DIRECTIONS}
                    value={entry.direction}
                  />
                )}
              </span>
            );
          })}
          <TextInput
            aria-label={`${label}, another one`}
            autoCapitalize="none"
            autoComplete="off"
            controlSize="sm"
            onBlur={() => typed.trim() && choose(interfacesIn(typed))}
            onChange={(event) => change({ typed: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !typed.trim()) return;
              event.preventDefault();
              choose(interfacesIn(typed));
            }}
            placeholder={
              kind === "any"
                ? "Another name, or a start such as ens*"
                : listed.length > 0
                  ? "Another name"
                  : "Name, for example eth0"
            }
            spellCheck={false}
            value={typed}
          />
        </span>
      )}
    </span>
  );
}

/** Interfaces that can be chosen here, the likeliest first. */
function useReportedInterfaces(
  kind: InterfaceKind,
  clientId: string | undefined,
  used: string | null,
): string[] {
  const { telemetryNetworkRates, telemetryTunnels } = useConsole().dashboard;
  return useMemo(() => {
    const eligibility = networkInterfaceEligibilityOf(used ?? "");
    const found = new Map<string, { busy: boolean; servers: Set<string> }>();
    const add = (
      source: "host" | "tunnel",
      record: { client_id: string; interface: string },
      busy: boolean,
    ) => {
      if (clientId && record.client_id !== clientId) return;
      // Others never count, so they are offered only where that is decided.
      if (
        kind !== "any" &&
        !networkInterfaceIsEligible(eligibility, source, record.interface)
      ) {
        return;
      }
      const id =
        source === "tunnel" && kind === "counted"
          ? `${TUNNEL}${record.interface}`
          : record.interface;
      const entry = found.get(id) ?? { busy: false, servers: new Set() };
      entry.busy ||= busy;
      entry.servers.add(record.client_id);
      found.set(id, entry);
    };
    for (const rate of telemetryNetworkRates) {
      add("host", rate, rate.rx_bps_avg + rate.tx_bps_avg > 0);
    }
    if (kind !== "host") {
      for (const tunnel of telemetryTunnels) add("tunnel", tunnel, false);
    }
    // Tunnels leave idle ones behind, such as erspan0, that nobody looks for.
    return [...found]
      .sort(
        ([left, a], [right, b]) =>
          Number(b.busy) - Number(a.busy) ||
          b.servers.size - a.servers.size ||
          NAMES.compare(left, right),
      )
      .map(([id]) => id);
  }, [clientId, kind, telemetryNetworkRates, telemetryTunnels, used]);
}
