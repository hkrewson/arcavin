# Homelab deployment and recovery

This profile runs one workspace with one active human owner. See [Studio accounts](studio-accounts.md) for setup, administration and recovery. Use a non-root deployment account with Docker Compose v2, Bash, OpenSSL, Node 24 and npm 11. Docker access is privileged. Keep the host, its storage and the deployment account private. Run the commands from the repository root. The development project and its fixture volumes are independent.

## Install

```sh
export ARCAVIN_SITE=main
export STUDIO_BIND=127.0.0.1:9443
lab=ops/homelab/lab.sh
ops/homelab/build.sh
"$lab" prepare
```

The build installs locked dependencies, checks API contracts and TypeScript, then packages Rust release binaries, the compiled Studio assets and the isolated script runner. Use unqualified local tags starting with `arcavin-` for source builds. Retain ARCAVIN_IMAGE, STUDIO_IMAGE and SCRIPT_IMAGE across operations. For published images, skip the build and follow the [signed release instructions](container-hardening.md) before running the lab commands. Record the source revision and image IDs with each deployment.

Prepare creates a private directory under `.local/lab-main`, with independent random bootstrap, migration and application passwords. Preserve this directory across updates. PostgreSQL needs to read its bootstrap file after changing UID, so that file is readable inside the private 0700 directory. Keep the directory permissions intact. The runtime containers receive only their own password file. Database URLs are assembled inside the application containers and remain visible to privileged operators.

Install the HTTPS certificate chain as `.local/lab-main/tls/server.crt` and its matching private key as `tls/server.key` in the same site directory. Use a certificate trusted by your clients with the intended hostname and restrict private keys to the deployment user. For LAN access set STUDIO_BIND to the specific trusted interface and port, and restrict inbound access at the host firewall. The default binds only to loopback.

```sh
"$lab" init
"$lab" up
"$lab" compose ps
"$lab" compose logs --tail 50 api worker studio
```

Init runs once on an empty site. It creates database roles and schemas, applies migrations and writes a 30-minute single-use code to `.local/lab-main/access/owner.code`. Open **Set up or recover** on the sign-in screen. On upgrades or expiry, issue a new code with `"$lab" owner-code`. Studio serves static files and proxies the API over the same HTTPS origin. Verify `/health/ready` using the trusted hostname. The database, API and worker publish no ports. TLS terminates at Studio. Internal connections use a private Compose network on the manager host. PostgreSQL uses a persistent named volume with checksums. Inspect worker logs and calculation progress separately from API readiness. Log rotation is bounded per service.

## Remote hosts

The gateway is opt-in. Install its own server chain, private key and client trust root in the site’s `gateway/` directory as `server.crt`, `server.key` and `ca.crt`. Keep signing keys offline. Set GATEWAY_BIND to the private interface and port for agents, then run `"$lab" compose --profile agents up -d gateway`. Restrict that listener to agent hosts. Follow [agent enrollment and rotation](agents.md) using the HTTPS API.

For [automatic registration](agents.md#p275-01--automatic-connection-registration), keep source definitions in the optional agent environment file. On each remote host load the matching Rust image, set ARCAVIN_IMAGE, and set AGENT_DIR to an absolute private directory containing config.json, the trust root, client identity, enrollment token and source URL files. Use paths under `/agent` in config.json. Use a read-only source role, explicit table allowlist and `allow_plaintext: false`. Ensure the configured names resolve from the container and the source certificate is trusted. No Docker socket or incoming agent port is required.

```sh
bash ops/homelab/agent-up.sh
```

## Back up

Generate a random 32-byte key once on protected storage outside the checkout. Keep a second secure copy separate from archives. Losing all copies prevents recovery. Use absolute paths. The example assumes existing private directories on mounted storage.

```sh
export ARCAVIN_BACKUP_KEY=/secure/keys/arcavin.key
(umask 077; set -C; openssl rand 32 > "$ARCAVIN_BACKUP_KEY")
"$lab" backup "/backups/arcavin-$(date -u +%Y%m%dT%H%M%SZ).arcavin"
```

Each backup streams one consistent PostgreSQL custom dump through AES-256-GCM with a random 12-byte nonce and a 16-byte authentication tag. The output directory must support hard links. A successful pipeline publishes a new archive without replacing an existing file. The dump includes metadata, managed rows, mirror data, links, grants, receipts, audit history and jobs. External databases, cluster passwords, certificates, agent configuration and the encryption key need separate protection. Avoid schema changes during the dump. Check the exit code, copy completed archives off-host and regularly rehearse recovery. Backup scheduling, retention, recovery targets and destination remain operator choices. This is snapshot recovery without point-in-time replay.

## Recover into a fresh site

Keep the original site isolated and stop competing writers before cutover. Use trusted archives and matching application images first. Restore needs space for the decrypted dump in the private target directory and the new database volume. The temporary dump is removed on normal exit. Inspect for remaining private temporary files after an abrupt host interruption.

```sh
export ARCAVIN_SITE=recovered
export STUDIO_BIND=127.0.0.1:9543
"$lab" prepare
"$lab" restore /backups/selected.arcavin
```

Restore authenticates the archive before opening the database, refuses initialized targets, and imports in a single transaction with application and migration logins disabled. The recovery transaction revokes old tokens, issues a seven-day owner token, clears agent enrollment, pauses automation rules and mirrors, cancels queued scripts, pending or in-flight webhook deliveries, unfinished imports and agent jobs, discards private staging, and releases local calculation leases. It preserves the last publication and records a recovery audit event. Migration validation runs before the application starts. On failure keep the target offline and retry with a new site name.

[Paired mirrors](mirror-pairs.md) retain their membership and last publication. Restore clears the shared interval and due time, cancels both sides of unfinished work and leaves individual schedules paused. Record the intended cadence before cutover. After re-enrollment, unpair to renew both individual grants, verify each mirror and review the relationship. Pair them again in manual mode and check a joint publication before setting a shared interval.

Install a trusted certificate and key in the recovered site’s tls directory. Run `"$lab" up` on loopback and use the recovered site's new owner token. Compare known records, formula values, relationship traversal, mirror freshness and access grants against the backup date. Reconcile changes since that date, including identity revocations. Retire the original writers before exposing the replacement. Rotate agent credentials through the API, re-enroll each reviewed host and verify its source mapping. Re-enable individual mirrors in Studio with a current token and check one manual publication before restoring schedules.

## Upgrade and rollback

1. Retain the previous image tags, source revision and configuration. Pause writers and stop the enabled services with `"$lab" compose --profile agents --profile scripts --profile webhooks stop gateway studio api worker script-worker script-runner dispatcher`. Keep the database running.
2. Take an encrypted archive. Confirm recovery into an isolated site before upgrading valuable data.
3. Build the new release with new image tags. Run `"$lab" up` to apply migrations before services start. Check readiness, data, worker progress and logs, then update the gateway and remote agents together. Review queued actions before explicitly starting any previously enabled [script services](scripts.md) or [webhook dispatcher](webhooks.md). The standard up command leaves those profiles off.
4. If validation fails, stop the upgraded services. Recover the pre-upgrade archive under a fresh name with the previous images. Reconcile any intervening writes before switching clients. Avoid downgrading an already migrated database. Ordinary `"$lab" compose --profile agents down` retains the data volume. Never add the volume deletion flag on a real site.

## Rehearsal

Run `npm run test:homelab` after building the server, Studio and runner images. It uses disposable named projects, loopback ports 19443 and 19444 and private temporary keys. It deletes only the rehearsal projects and their volumes. The test forces a database crash, checks HTTPS recovery and write replay, restores into a fresh project, verifies paused external work and local recalculation, then enrolls a new agent in a separate project and imports two fixture rows. See [acceptance results](evidence/p1-11/acceptance.md). The [Phase 3 acceptance report](phase-3-acceptance.md) covers the script isolation checks, delivery cancellation and deployment verification.

See [Scheduled backups](scheduled-backups.md) for recurring encrypted exports, remote verification and destination retention.
