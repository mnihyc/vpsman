# Tutorial 08: Agent Updates

Agent updates use external HTTPS artifacts. The API is a private operator
control-plane service; it records release metadata and dispatches jobs, but it
does not host public update binaries and does not expose artifact byte routes.

The default self-update source is the GitHub release manifest:

```text
https://github.com/mnihyc/vpsman/releases/latest/download/version.json
```

Agents installed by the one-line bootstrap installer start with autonomous
updates disabled. Bootstrap intentionally rejects runtime-policy environment
variables, including `VPSMAN_AGENT_UNMANAGED_UPDATE_ENABLED`; enable
`update.unmanaged_enabled` later through a reviewed incremental config patch.
When enabled, the autonomous updater reads
`version.json`, downloads its matching architecture-specific musl agent asset,
records its content identity, stages it, activates it, and restarts the agent
according to local update settings.

The release tag owns the shipped version. Release binaries embed the same
tag-derived version that appears in `version.json`, so an agent reports
`current` only when its embedded release version matches the manifest.

## Rolling Update Contract

The control plane, gateways, and agents use explicit required protocol versions.
Deploy matching release artifacts as one coordinated update. Each command
family reports an unsupported version as a completed `rejected` target instead
of terminating the agent process; other supported operations remain available.

The direct `agent_update` command is the permanent recovery path. It always
uses the v1 command contract containing the complete HTTPS artifact URL and
SHA-256 digest. Future incompatible update behavior must use a new command
variant; required fields must never be added to the existing update variants.
Published `version.json` manifests must use schema 3.

After a runtime config sync succeeds, the agent atomically records the last
accepted config at
`<agent-state-dir>/runtime-config/last-accepted.json`. It loads and reconciles
that config before reconnecting after an update or ordinary restart. An
unavailable or incompatible control plane therefore does not erase the last
accepted telemetry, update, execution, backup, or managed-tunnel settings.
Corrupt cache data is ignored with a warning and never replaces bootstrap
identity or gateway trust settings.

Operators can enable or disable autonomous updates in the console: for one VPS
under **Configuration > Servers**, for many under **Configuration > Change
settings**, either setting by setting or with one of the built-in templates for
updates. A duplicated template can be edited, reused, or deleted.
The CLI can apply the same setting with an incremental config patch:

```toml
[update]
unmanaged_enabled = true
unmanaged_version_url = "https://github.com/mnihyc/vpsman/releases/latest/download/version.json"
unmanaged_interval_secs = 86400
unmanaged_jitter_secs = 86400
unmanaged_activate = true
unmanaged_restart_agent = true
```

```sh
preview_json="$(cargo run -p vpsctl -- config-patch \
  --config-file ./enable-autonomous-updater.toml \
  --tags edge)"
preview_hash="$(jq -er '.preview_hash' <<<"$preview_json")"

cargo run -p vpsctl -- config-patch \
  --config-file ./enable-autonomous-updater.toml \
  --tags edge \
  --preview-hash "$preview_hash" \
  --confirmed
```

## Publish External Release Metadata

Build the static agent and publish it through GitHub Releases or another
operator-controlled HTTPS host:

```sh
cargo build -p vpsman-agent --release --target x86_64-unknown-linux-musl
sha256sum ./target/x86_64-unknown-linux-musl/release/vpsman-agent
```

Record the external release metadata in the private API, here or with
**Automation > Agent updates > Registered builds > Register build**:

```sh
cargo run -p vpsctl -- agent-update-release-record \
  --name vpsman-agent \
  --version X.Y.Z \
  --channel stable \
  --artifact-url https://github.com/<owner>/vpsman/releases/download/vX.Y.Z/vpsman-agent-linux-x86_64-musl \
  --sha256-hex <64_hex_sha256> \
  --size-bytes <artifact_size_bytes> \
  --confirmed
```

Add rollback metadata when the previous binary is also externally hosted:

```sh
cargo run -p vpsctl -- agent-update-release-record \
  --name vpsman-agent \
  --version X.Y.Z \
  --channel stable \
  --artifact-url https://github.com/<owner>/vpsman/releases/download/vX.Y.Z/vpsman-agent-linux-x86_64-musl \
  --sha256-hex <64_hex_sha256> \
  --rollback-artifact-url https://github.com/<owner>/vpsman/releases/download/vA.B.C/vpsman-agent-linux-x86_64-musl \
  --rollback-sha256-hex <64_hex_rollback_sha256> \
  --confirmed
```

Inspect recorded releases:

```sh
cargo run -p vpsctl -- agent-update-releases --limit 10
cargo run -p vpsctl -- agent-update-release-latest --name vpsman-agent --channel stable
```

When `require_registered_agent_updates` is enabled, every explicit update
lifecycle job is hash-bound to the release registry: manual staging and
activation require the registered primary artifact SHA, rollback requires the
registered rollback artifact SHA. Manifest-check jobs are dispatched to the
agent, which resolves the manifest for its own architecture, downloads that
asset, computes its content identity, and asks the gateway/API to approve the
observed artifact before staging. Missing manifests, unsupported architectures,
unregistered hashes, or verification round-trip failures terminalize the check
job without staging.

## Dispatch A Direct Update Job

In the console, **Automation > Agent updates** lists the VPSs by the build they
run. Choose some and use **Update agents**; the **Servers** list offers the same.
Both open **Run** with the chosen VPSs, the default GitHub manifest URL, and
delivery in stages. Without a choice Run asks for the VPSs and never takes all
of them by itself.

Manifest-check jobs are privileged mutating jobs when activation is enabled. They
read the supplied external `version.json`, use the explicit release asset URLs in
that manifest, stage the selected binary, and can activate/restart the agent in
the same reviewed job. Agents only stage semver-newer manifests;
current versions report `current`, older versions report `downgrade_blocked`,
and non-semver versions report `version_not_orderable`:

```sh
cargo run -p vpsctl -- agent-update-check \
  --version-url https://github.com/mnihyc/vpsman/releases/latest/download/version.json \
  --tags edge \
  --confirmed
```

The CLI default checks and stages only. In the console **Switch to it when it is
newer** and **Restart the agent, so it is used at once** are both on, so every
VPS can select, verify, promote, and restart its own architecture-specific
manifest artifact in the same reviewed job. Clear the first one for a stage-only
check. CLI operators add `--activate --restart-agent` for the same combined
behavior.

Manual update jobs download from the supplied external HTTPS URL, verify
SHA-256, stage the binary, and create local rollback material. Use **Run >
Install agent build** or the CLI when the operator wants to pin an exact
artifact URL and digest instead of using the release manifest. The release
registry stores URL hashes for admission/audit and does not expose raw artifact
URLs back into Run.

```sh
cargo run -p vpsctl -- agent-update \
  --artifact-url https://github.com/<owner>/vpsman/releases/download/vX.Y.Z/vpsman-agent-linux-x86_64-musl \
  --sha256-hex <64_hex_sha256> \
  --tags edge \
  --confirmed
```

Use normal job inspection commands to review progress:

```sh
cargo run -p vpsctl -- jobs --limit 20
cargo run -p vpsctl -- job-targets --job-id <job_uuid>
cargo run -p vpsctl -- job-target-status-download \
  --job-id <job_uuid> \
  --output-file ./agent-update-status.tar
cargo run -p vpsctl -- job-outputs --job-id <job_uuid>
cargo run -p vpsctl -- job-follow --job-id <job_uuid>
```

## Activate Or Roll Back

Activation and rollback are explicit privileged jobs. Dispatch them to the
operator-reviewed targets just like any other mutating job. In the console,
**Roll back agents** is in the selection bar of **Automation > Agent updates**,
and a build under **Registered builds** offers both with **Use on servers**.

Activate a staged binary:

```sh
cargo run -p vpsctl -- agent-update-activate \
  --staged-sha256-hex <64_hex_sha256> \
  --tags edge \
  --restart-agent \
  --confirmed
```

Roll back to the local rollback binary:

```sh
cargo run -p vpsctl -- agent-update-rollback \
  --rollback-sha256-hex <64_hex_rollback_sha256> \
  --tags edge \
  --confirmed
```

Unprivileged targets report degraded mutation capability by default. Use
`--force-unprivileged` only for a deliberate best-effort attempt.
