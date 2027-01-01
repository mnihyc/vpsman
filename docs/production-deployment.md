# Production Deployment and Recovery

This runbook covers the vpsman control plane. Managed-VPS backup and restore
jobs are separate product workflows; they do not back up the control-plane
database, deployment secrets, or release state.

## Install a Pinned Deployment Bundle

Production installations should start from a versioned GitHub release bundle,
not a mutable source branch or `latest`. Set the repository and reviewed stable
tag, then download that exact bundle:

```sh
export VPSMAN_RELEASE_REPO=mnihyc/vpsman
export VPSMAN_RELEASE_TAG=vX.Y.Z
release_url="https://github.com/${VPSMAN_RELEASE_REPO}/releases/download/${VPSMAN_RELEASE_TAG}"

curl -fLO "${release_url}/vpsman-deploy-${VPSMAN_RELEASE_TAG}.tar.gz"

tar -xzf "vpsman-deploy-${VPSMAN_RELEASE_TAG}.tar.gz"
cd "vpsman-deploy-${VPSMAN_RELEASE_TAG}"
```

The control-plane host currently needs x86-64 Linux, rootful Docker Engine 27
or newer with Compose, `cmp`, `curl`, `diff`, `flock`, `python3`, `tar`, and
`unzip`. The gateway's dedicated IPv6-enabled Docker network relies
on Engine-managed address allocation. ARM64 remains supported for agents and
the standalone `vpsctl` artifact, but the published server bundle is currently
x86-64 only.

The exact release's `version.json` selects the vpsman application payloads, but
the shipped Compose file currently uses upstream major/minor image tags rather
than repository-owned digest pins. Those PostgreSQL, Debian, and Nginx tags are
mutable, so two otherwise pinned installations can resolve different container
image bytes. Production operators that require fully reproducible images must
mirror and digest-pin reviewed images in their maintained Compose file, record
those digests with the control-plane backup, and carry the pins forward while
reviewing deployment-file changes. The project does not currently publish
authoritative image digests.

Before first start:

1. Copy `.env.example` to `.env`, set a unique URL-safe PostgreSQL password,
   and restrict the file to its operator account.
2. Review `config/vpsman.toml`; keep the internal API and gateway-control
   interfaces private.
3. Keep `config/secrets/`, `.env`, and `runtime/` out of source control, logs,
   and unencrypted backup destinations.
4. Generate the first secret set through the updater with a strong local super
   password:

```sh
cp .env.example .env
chmod 600 .env
# Edit .env and config/vpsman.toml now.

umask 077
export VPSMAN_SUPER_PASSWORD='<local_super_password>'
./update.sh first-start "$VPSMAN_RELEASE_TAG"
unset VPSMAN_SUPER_PASSWORD

curl -fsS http://127.0.0.1:5173/health
./runtime/cli/current/vpsctl --version
```

Save the `VPSMAN_SUPER_SALT_HEX=...` line printed by first-start. Operators need
that generated salt together with the super password for browser and CLI
privilege unlock. The deployment keeps a private persistent copy at
`./config/secrets/operator-privilege.env`.

Create the first operator before allowing other users to reach the console.
Treat the one-time bootstrap boundary as administrative access.
First-start snapshots PostgreSQL before launching the API, including when the
database was restored from a backup. If activation fails, `update.sh` restores
that snapshot before removing the failed payload.

## Network Exposure

The shipped defaults bind the browser console and raw TCP agent gateway to
loopback. Keep them that way for local evaluation.

For remote operators, put the console behind an operator-owned HTTPS reverse
proxy or private network and set `VPSMAN_FRONTEND_BIND` only to the address that
proxy needs. Do not expose the API container, `/internal/`, the PostgreSQL
service, or the gateway-control interface.

The supported public path remains client to external TLS provider to bundled
Nginx to private API. An operator-created monitoring share uses that same HTTPS
frontend origin and only the token-authorized, allowlisted public monitoring
routes; it is not a reason to publish the API container or change proxy trust.
Treat each complete shared-view URL as a bearer credential, distribute it only
to its intended readers, and revoke it from **Monitoring > Shared pages** when it
should stop working. HTTPS is required for public use, including the secure
visitor cookie used for access evidence.

Remote agents need a reachable raw TCP endpoint; this is not an HTTP/WebSocket
route. An unqualified host-port mapping such as
`VPSMAN_GATEWAY_PUBLISH=59443:9443` publishes the gateway on both IPv4 and IPv6
at port 59443. An explicit mapping such as
`VPSMAN_GATEWAY_PUBLISH=127.0.0.1:9443:9443` remains IPv4 loopback-only. Restrict
the host firewall for both address families to the expected source networks
where practical, configure NAT forwarding when needed, and advertise the
externally reachable endpoint to agents. Agent traffic is authenticated and
encrypted with the configured Noise identities, but that does not replace host
firewalling, rate limiting, monitoring, or key rotation.

The bundled Compose model gives only the raw gateway a dual-stack ingress
network; the internal API network remains IPv4-only. Verify source attribution
with a canary agent connecting through each externally advertised address. A
localhost or host-hairpin test can report a Docker bridge address and is not
evidence of the external path.

## Control-Plane Backup

Define an RPO, retention period, encryption method, and off-host destination
before production use. For an immediate database-only restore point, run:

```bash
cd /path/to/the/versioned-deployment
./update.sh backup
```

This creates a transactionally consistent live PostgreSQL archive under
`runtime/update-backups/`, validates it with `pg_restore --list`, and leaves the
application services running. The archive is mode `0600`, local, unencrypted,
and unpruned. It does not include deployment configuration, secrets,
`runtime/data`, or an external object store, so it is not a full control-plane
backup.

The following creates a consistent maintenance-window backup for the default
filesystem object store:

```bash
set -Eeuo pipefail
cd /path/to/the/versioned-deployment
umask 077

[[ -d runtime ]] || {
  echo "runtime directory is missing; reconcile the deployment before backup" >&2
  exit 1
}
exec 9>runtime/update.lock
if ! flock -n 9; then
  echo "another update, rollback, recovery, or backup is already running" >&2
  exit 1
fi

[[ -f RELEASE_TAG ]] || {
  echo "RELEASE_TAG is missing or invalid; reconcile the active release before backup" >&2
  exit 1
}
active_release="$(sed -n '1p' RELEASE_TAG)"
if [[ ! "$active_release" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]]; then
  echo "RELEASE_TAG is missing or invalid; reconcile the active release before backup" >&2
  exit 1
fi

backup_dir="../vpsman-control-plane-$(date -u +%Y%m%dT%H%M%SZ)"
if ! mkdir -m 0700 -- "$backup_dir"; then
  echo "backup destination already exists or cannot be created: $backup_dir" >&2
  exit 1
fi
dump_partial="$backup_dir/.postgres.dump.partial"
dump_final="$backup_dir/postgres.dump"
archive_partial="$backup_dir/.deployment-files.tar.gz.partial"
archive_final="$backup_dir/deployment-files.tar.gz"
application_services_stopped=0

restart_application_services() {
  if [[ "$application_services_stopped" -eq 1 ]]; then
    docker compose start api gateway worker frontend
  fi
}

publish_no_clobber() {
  local partial="$1" final="$2"

  mv -T --no-clobber -- "$partial" "$final"
  if [[ -e "$partial" || -L "$partial" ]]; then
    echo "refusing to overwrite unexpected backup destination: $final" >&2
    return 1
  fi
  [[ -f "$final" && ! -L "$final" ]] || {
    echo "backup publication did not create a regular file: $final" >&2
    return 1
  }
}
trap restart_application_services EXIT

application_services_stopped=1
docker compose stop api gateway worker frontend
docker compose exec -T postgres sh -ec \
  'pg_dump --format=custom --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  >"$dump_partial"
[[ -s "$dump_partial" ]] || {
  echo "PostgreSQL backup is empty" >&2
  exit 1
}
docker compose exec -T postgres sh -ec \
  'exec pg_restore --exit-on-error --file=/dev/null' \
  <"$dump_partial"
publish_no_clobber "$dump_partial" "$dump_final"

tar -czf "$archive_partial" \
  .env compose.yml nginx.conf config runtime/data runtime/downloads RELEASE_TAG
[[ -s "$archive_partial" ]] || {
  echo "deployment-files archive is empty" >&2
  exit 1
}
tar -tzf "$archive_partial" >/dev/null
publish_no_clobber "$archive_partial" "$archive_final"

docker compose start api gateway worker frontend
application_services_stopped=0
curl -fsS http://127.0.0.1:5173/health
trap - EXIT
```

The shared `runtime/update.lock` prevents backup, update, rollback, and recovery
from overlapping. Stopping the four application services freezes control-plane
mutations while PostgreSQL remains available for `pg_dump`. The example
exclusively creates a mode-0700 destination, fully reads the custom-format dump
with `pg_restore`, validates the deployment archive, and publishes each
artifact with a same-filesystem, no-clobber rename. A same-second rerun or an
unexpected final file therefore aborts instead of overwriting evidence. If any
backup command fails, restart the stopped services after preserving the partial
artifact for diagnosis. Do not archive `runtime/postgres/data` while PostgreSQL
is running and do not treat a raw data directory as a portable substitute for
`pg_dump`.

`RELEASE_TAG` is created by the versioned bundle and updated atomically only
after the updater commits a healthy first start, update, or rollback.
The deployment archive also retains the maintained Compose and Nginx files,
including any reviewed local image-digest pins or ingress changes.

`runtime/data` includes the default object store and gateway spool. If
`config/vpsman.toml` points to an external object store, snapshot that store
with matching retention and consistency guarantees as a separate step.

Encrypt the database dump and deployment archive before sending them off-host.
The archive contains database credentials, gateway keys, privilege-verifier
material, internal tokens, backup objects, job output, and transferred files.
Regularly test that a retained backup can be decrypted and restored.

## Restore and Disaster Recovery

Test recovery on an isolated network first. Block the raw gateway port so a
rehearsal cannot compete with the production control plane for live agents.

1. Read and export the tag with
   `export VPSMAN_RELEASE_TAG="$(tar -xOf deployment-files.tar.gz RELEASE_TAG)"`,
   then obtain that exact deployment bundle.
2. Extract the deployment bundle, then extract `deployment-files.tar.gz` into
   its root. Confirm `.env`, `config/secrets/`, and `runtime/data` permissions.
3. Start only PostgreSQL and wait until it accepts connections.
4. Restore the custom-format dump.
5. Download the pinned release payload, start the stack, and verify health,
   operator authentication, agent identity, object access, and audit history.

```sh
set -Eeuo pipefail
docker compose up -d postgres
postgres_ready=0
for attempt in $(seq 1 60); do
  if docker compose exec -T postgres sh -ec \
    'pg_isready --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"'
  then
    postgres_ready=1
    break
  fi
  sleep 2
done
if [[ "$postgres_ready" -ne 1 ]]; then
  echo "PostgreSQL did not become ready within 120 seconds" >&2
  exit 1
fi

docker compose exec -T postgres sh -ec \
  'pg_restore --clean --if-exists --no-owner --no-privileges \
    --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  < /path/to/postgres.dump

./update.sh first-start "$VPSMAN_RELEASE_TAG"
curl -fsS http://127.0.0.1:5173/health
docker compose ps
```

API and worker apply the bundled schema with the ordinary SQLx migration
runner. A schema application failure aborts readiness.

## Upgrade and Rollback

Use `./update.sh status` in the deployment directory to compare the
installed release manifests, CLI version, four application service states,
API response and served console. It does not download assets, modify release
records or restart anything. The gateway and worker lines report container
state. Their process health still needs **Settings > Health** and service
logs. After changing a startup setting, run `./update.sh restart` with
the affected application names, for example `./update.sh restart api worker`.
It waits until the API answers. A gateway or worker with a wrong setting can
still stop again after that, so check **Settings > Health**.
See the deployment README for details.

Before every production upgrade:

1. Read the target release notes, this runbook, and `SECURITY.md`.
2. Take and test a control-plane backup.
3. Download the exact-tag target deployment bundle.
4. Compare its `.env.example`, `compose.yml`, `nginx.conf`, `update.sh`, and
   `config/vpsman.toml` with the installed deployment.
   Merge reviewed deployment changes without overwriting `.env`,
   `config/secrets/`, or `runtime/`.
5. Run `./update.sh vX.Y.Z`, then check `/health`, `docker compose ps`, recent
   service logs, operator sign-in, and a canary agent before wider operations.

Use `latest` only for disposable environments; it makes change review and
recovery less reproducible. Prereleases are not production-supported.

For an existing deployment, the updater stops application writers, stores a
PostgreSQL dump under
`runtime/update-backups/`, activates all three payloads as one transaction, and
checks readiness and release identity. If an interrupted transaction remains,
run `./update.sh recover` and preserve its evidence if automated recovery
refuses to proceed. This local safeguard does not replace an encrypted,
off-host control-plane backup. These sensitive local dumps are mode-restricted
but are not automatically encrypted or pruned; monitor their disk use and apply
the reviewed retention policy after recovery points are safely stored off-host.
Successful activation also updates `RELEASE_TAG`; do not hand-edit it to a tag
that is not actually active.

A release that upgrades the database can need longer than the 180 seconds the
updater waits if **Activity** holds many millions of entries or the disk is
slow. The updater would then restore the earlier release. Start such an update
with `VPSMAN_UPDATE_HEALTH_TIMEOUT_SECS=1800 ./update.sh vX.Y.Z`. The maximum
is 3600.

`./update.sh rollback` transactionally swaps the server, frontend, and CLI
payloads with their previous copies after taking another database dump. It does
not reverse database migrations,
deployment file changes, configuration changes, or external side effects.
Restore the matching database and deployment backup whenever those also need
to be reversed. Keep the gateway blocked until exactly one recovered control
plane is authoritative.

### Going back to an earlier release

`./update.sh rollback` is enough if the update did not upgrade the database.
Otherwise the earlier release does not start. v0.6.0 and v0.6.2 upgrade the
database, so v0.6.1 refuses one that v0.6.2 has upgraded, and v0.5.44 refuses
both. The updater then waits, gives up and restores the newer release.

To go back in that case, first restore the database dump the updater saved
before the update. Its name has the time of the update and the new release,
such as `pre-update-20270102T010203Z-v0.6.2.dump`. Everything recorded since
then is lost. `./update.sh backup` below saves the present database in case
you need it again.

```sh
set -Eeuo pipefail
cd /path/to/the/versioned-deployment
dump=runtime/update-backups/pre-update-20270102T010203Z-v0.6.2.dump

./update.sh backup
docker compose stop frontend gateway worker api
docker compose exec -T postgres sh -ceu '
  dropdb --if-exists -U "$POSTGRES_USER" "$POSTGRES_DB"
  createdb -U "$POSTGRES_USER" -O "$POSTGRES_USER" "$POSTGRES_DB"
  exec pg_restore --exit-on-error --no-owner --no-acl \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB"
' <"$dump"
./update.sh rollback
```

`rollback` returns to the release that was active immediately before the
current one. Check the result with `./update.sh status`. Close terminals that
are listed as open again. They ended with the update, and other jobs of those
servers can wait for them.
