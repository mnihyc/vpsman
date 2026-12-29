import type {
  RuntimeTunnelCommand,
  RuntimeTunnelControl,
  RuntimeTunnelLifecycleHooks,
  TunnelEndpointSide,
  TunnelKind,
} from "./types";

/** In the order in which they run. */
export const HOOK_ORDER = [
  "pre_start",
  "post_start",
  "pre_shutdown",
  "post_shutdown",
] as const satisfies readonly (keyof RuntimeTunnelLifecycleHooks)[];

export type TunnelHookDraft = {
  argv: string;
  timeout: string;
  output: string;
};

type TunnelEndpointAdvancedDraft = {
  configOverride: string;
  hooks: Record<keyof RuntimeTunnelLifecycleHooks, TunnelHookDraft>;
};

export type TunnelAdvancedDraft = Record<
  TunnelEndpointSide,
  TunnelEndpointAdvancedDraft
>;

export function tunnelAdvancedFromRuntime(
  runtime?: RuntimeTunnelControl,
): TunnelAdvancedDraft {
  const endpoint = (side: TunnelEndpointSide): TunnelEndpointAdvancedDraft => ({
    configOverride: runtime?.openvpn?.[`${side}_config_override`] ?? "",
    hooks: Object.fromEntries(
      HOOK_ORDER.map((key) => {
        const command = runtime?.hooks?.[side]?.[key];
        return [
          key,
          {
            argv: command?.argv.join("\n") ?? "",
            timeout: command?.max_timeout_secs == null
              ? ""
              : String(command.max_timeout_secs),
            output: command?.max_output_bytes == null
              ? ""
              : String(command.max_output_bytes),
          },
        ];
      }),
    ) as TunnelEndpointAdvancedDraft["hooks"],
  });
  return { left: endpoint("left"), right: endpoint("right") };
}

function commandFromDraft(
  draft: TunnelHookDraft,
): RuntimeTunnelCommand | undefined {
  if (!draft.argv.trim()) return undefined;
  return {
    // Parse only on submission: skip blank lines without trimming actual arguments.
    argv: draft.argv
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((line) => line.trim().length > 0),
    ...(draft.timeout.trim() ? { max_timeout_secs: Number(draft.timeout) } : {}),
    ...(draft.output.trim() ? { max_output_bytes: Number(draft.output) } : {}),
  };
}

export function withTunnelAdvanced(
  runtime: RuntimeTunnelControl,
  kind: TunnelKind,
  draft: TunnelAdvancedDraft,
): RuntimeTunnelControl {
  if (runtime.manager !== "agent_builtin") return runtime;
  const hooks = Object.fromEntries(
    (["left", "right"] as const).flatMap((side) => {
      const commands = Object.fromEntries(
        HOOK_ORDER.flatMap((key) => {
          const command = commandFromDraft(draft[side].hooks[key]);
          return command ? [[key, command]] : [];
        }),
      );
      return Object.keys(commands).length ? [[side, commands]] : [];
    }),
  );
  const openvpn = kind === "openvpn" && runtime.openvpn
    ? {
        openvpn: {
          ...runtime.openvpn,
          ...(draft.left.configOverride.trim()
            ? { left_config_override: draft.left.configOverride }
            : {}),
          ...(draft.right.configOverride.trim()
            ? { right_config_override: draft.right.configOverride }
            : {}),
        },
      }
    : {};
  return { ...runtime, ...openvpn, ...(Object.keys(hooks).length ? { hooks } : {}) };
}
