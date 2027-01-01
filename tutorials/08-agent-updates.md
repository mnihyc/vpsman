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

## Update a selection now

On **Servers > List**, check one or more rows and choose **Update agent** or
**Update agents** directly on the selection bar. On **Automation > Agent
updates**, use **Update selected**. The final review defaults to
installing a newer build and restarting the agent, with all selected
targets together. Use **Update options**
for another manifest or **Set up stages** for an optional rollout. Automatic
checks remain an independent setting.

The one-shot equivalent is `vpsctl update-agents -y edge-01 edge-02`. Omit
`-y` to preview. Use `--tag edge`, `--selector` or exact IDs to select the
servers. Choose `--version-url` for another manifest or `--configured-source`
to let each agent use its own configured source. `--stage-only` skips
activation. `--no-restart` activates and leaves the restart to you.
Staging a binary means keeping the download for later. To send a job
to one server first and pause before the rest, use `--first edge-01`.
These choices are independent.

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
**Automation > Agent builds > Register build**:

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

Choose the update action for the selection, unlock if prompted, then check
the servers and confirm. The default checks the latest GitHub release,
installs a newer build when available and restarts the agent. Restarting
interrupts work and terminals on that server.

An unprivileged agent can be skipped. If its service account owns the
installation, use **Try anyway** in the review to request an attempt with
that account’s existing permissions.

**Agent updates** groups the servers by the version of their agent, oldest
first. Search for a version or a server to narrow the list. With no checked
rows, **Update agents** names the number of matches across all pages.
**Only** narrows the list to older versions or to servers that did not report
one. The review lists eligible servers, offline servers that will wait, and any
exclusions. An explicit selection takes precedence over search and filter.
**Recent updates**, beside the list on a wide screen, shows the jobs of the
checked servers, or of those listed when none is checked. To enter a different selector,
use **Update** under **Run**.

After automatic restart the job waits for the agent to reconnect with the
approved file. The result shows the previous version, candidate, file size
and verified hash when reported. **All values** keeps the original steps.
The result distinguishes an already current installation from a verified
restart. A downloaded build can be activated later on that same server.

Fresh updates, build switches and rollbacks default to **All at once**.
For a gradual update, choose **Set up stages** in the multi-server review,
then select the first server, batch size and pause policy. **Update options**
opens the same selected servers in **Run** for a different manifest, restart
choice or time limit. **Use server settings** checks the source configured
on each agent. Editing an existing job preserves that choice. You can
change the **Order** on **Run** before confirming. **Run again** keeps
the original order when the selection still supports it. Choose
**Run all at once instead** to drop the stages, or
**Change and run** to edit the order.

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

The `agent-update-check` command above downloads and verifies a newer
build by default. Add `--activate --restart-agent` to install and restart.
The `update-agents` shortcut and the console both request installation
and restart by default. In the console, clear **Switch to it when it is
newer** to keep just the download, or clear **Restart the agent, so it is
used at once** to handle the restart yourself.

Manual update jobs download from the supplied external HTTPS URL, verify
SHA-256, stage the binary, and create local rollback material. Use **Download
build** under **Run** or the CLI when the operator wants to pin an exact
artifact URL and digest instead of using the release manifest. The release
registry stores URL hashes for admission/audit and does not expose raw artifact
URLs back into Run. **Download to servers**, in the row of a registered build,
fills in the registered file hash. Enter the HTTPS address. **Switch servers to
it** applies to agents with that file already downloaded.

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
and every build under **Automation > Agent builds** offers both in its row.

The server selection uses the previous binary kept on each agent. When
registration is required, choose the matching registered rollback hash.
The console fills it in when the registry has one unambiguous choice.
You can also enter the hash directly under **Run**.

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
