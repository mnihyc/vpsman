# Direct Gateway Agent Install

Agents never contact the browser panel or HTTP API during installation. Each VPS
is provisioned with its own agent identity material, the pinned gateway Noise
public key, and a prioritized raw TCP gateway endpoint list. The panel registers
the matching agent public key for inventory and revocation; it does not mint
install tokens. **Add server** in the console produces all of the values below
and the finished command.

## Required material

Generate or obtain these values before running the installer on a VPS:

- `VPSMAN_AGENT_CLIENT_ID`: stable client ID. New panel registrations default to
  a prefixed numerical ID such as `v-1042`; existing imported string IDs remain
  supported.
- `VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX`: the unique agent Noise private key for
  this VPS. Do not copy one VPS keypair to another VPS.
- `VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX`: gateway Noise public key hex.
- `VPSMAN_GATEWAY_ENDPOINTS`: comma or newline separated endpoint list in
  `label=host:port=priority` format. DNS names are supported; lower priority
  numbers are tried first.

Optional values:

- `VPSMAN_AGENT_BINARY_URL`: release artifact URL to download before installing.
- `VPSMAN_AGENT_BINARY_SHA256`: required 64-character SHA-256 hex when
  `VPSMAN_AGENT_BINARY_URL` is set.
- `VPSMAN_AGENT_ENABLE_SERVICE=0`: staging-only install that writes files but
  does not enable or start the service. The installer prints the exact
  foreground command after staging. The default is to start the service.

## Register the public identity

Register the agent public key in the panel/API so fleet inventory and gateway key
validation know the identity:

```sh
vpsctl noise-keygen
export VPSMAN_SUPER_PASSWORD='<local_super_password>'
export VPSMAN_SUPER_SALT_HEX='<server_super_salt_hex>'
vpsctl agent-identity-upsert \
  --client-id agent-nrt-04 \
  --client-public-key-hex <agent_noise_public_key_hex> \
  --display-name edge-nrt-04 \
  --tags country:JP,role:edge \
  --confirmed
```

Use `--replace-existing-key --confirmed` for a planned key rotation or to
recover a revoked client ID by assigning a new key. A deleted client ID is
permanently blocked and must not be reused.

Public-key ownership is global, not scoped only by client ID. Registration
rejects a key already assigned to another VPS and rejects any key retired by
rotation, revocation, or deletion. Rotation permanently retires the previous key;
reinstall that VPS with the new private key. Gateway hello validation rechecks
current ownership, so a stale connection cannot continue by claiming the old key.

## Install on the VPS

Download the stable bootstrap installer. It uses `version.json` as the
authority for the requested agent release.

The installer requires a standard Linux userspace with `awk`, `curl`, `flock`,
and `mktemp`.
The generated line contains the one-time agent private key. Run it only in a
trusted shell with command history disabled, then clear the clipboard; do not
paste it into tickets, shared terminals, chat, or logs.

```sh
release_tag=vX.Y.Z
curl -fLO https://raw.githubusercontent.com/mnihyc/vpsman/main/deploy/install-agent.sh
```

Root service example:

```sh
env \
  VPSMAN_AGENT_RELEASE="$release_tag" \
  VPSMAN_INSTALL_MODE=root \
  VPSMAN_AGENT_CLIENT_ID=agent-nrt-04 \
  VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX=<agent_noise_private_key_hex> \
  VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX=<gateway_noise_public_key_hex> \
  VPSMAN_GATEWAY_ENDPOINTS='primary=gw.example.com:9443=10,backup=gw-backup.example.com:9443=20' \
  bash ./install-agent.sh
```

Unprivileged service example:

```sh
env \
  VPSMAN_AGENT_RELEASE="$release_tag" \
  VPSMAN_INSTALL_MODE=user \
  VPSMAN_AGENT_CLIENT_ID=agent-nrt-04 \
  VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX=<agent_noise_private_key_hex> \
  VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX=<gateway_noise_public_key_hex> \
  VPSMAN_GATEWAY_ENDPOINTS='primary=gw.example.com:9443=10' \
  bash ./install-agent.sh
```

The installer writes a bootstrap-only `agent.toml`, installs a systemd unit, and starts the agent
unless `VPSMAN_AGENT_ENABLE_SERVICE=0` is set for an intentional staging-only
install. A staging-only run prints the exact `VPSMAN_AGENT_STATE_DIR=... \
vpsman-agent --config ... run` command needed to start the agent in the
foreground. Without systemd, a staging-only run does not replace an earlier
one: stop that agent and rename its `vpsman-agent` folder first.
Installer runs for the same agent home are serialized and a concurrent run is
refused before snapshots or installation changes. Reinstall is supported for an
unregistered, inactive staged unit or for the canonical
`vpsman-agent.service` when it is already enabled,
owned by the requested unit path, and exactly active or inactive. Linked,
disabled, runtime, masked, externally owned, or transitional unit states are
refused without replacing files or changing service registration; normalize
the service to a supported state and retry.
It does not call `/api`, `/.well-known`, or any panel-side lookup endpoint. The
local file contains only the client id, gateway endpoints and priority, Noise
key material, server trust, and gateway retry/connect timing. Display names
and tags are server inventory metadata; update policy, execution policy,
telemetry, backup limits, and tunnel settings are server runtime config.
Configure them through the API/frontend/CLI after registering the identity;
runtime changes are pushed as visible
`runtime_config_sync` jobs after the agent connects, and the server marks the
per-agent applied runtime config only after that agent's sync target succeeds.

Runtime command traffic is protected by the gateway Noise session. No extra
server-side command-authentication key is provisioned. Operator authentication
stays at the API token layer, and privileged mutation authorization stays
request-bound through the local super-password assertion that the private
gateway verifies.
