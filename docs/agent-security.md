# SEC-06 · Remote agents and script isolation

## Deployment boundaries

Keep the gateway private and optional. The service can see agent jobs, previews, audit data, transfer metadata and the approved columns of actively mapped tables across the database. It can affect staging, delivery state, scheduling and calculation queues. It remains a trusted service. The database role does not isolate individual agents from one another. Continue enforcing identity, workspace and job ownership in the gateway.

Fresh installations use a separate gateway password. For an existing lab.sh site back up first, stop the gateway and writers, leave PostgreSQL running and run `bash ops/homelab/lab.sh prepare-gateway` once before `lab.sh up`. Verify that the password file is private. The new container must mount only gateway-password at /password. For standalone Compose installations provision the equivalent separate NOLOGIN NOINHERIT role and credential, grant database CONNECT, run migrations and apply [gateway.sql](../ops/postgres/gateway.sql) as bootstrap with ON_ERROR_STOP. Enable LOGIN only after successful grants. Keep the previous deployment configuration with the recovery point. Never use dev-gateway.sql outside the disposable development stack.

The SQL runs after migrations. It adds null-only lock columns where PostgreSQL requires UPDATE for row locks, and maintains read grants for mapped field columns on mapping changes. Test enrollment and a job before resuming schedules. Review grants again after schema changes.

## Local reader policy

Add a reader_policy to a source in config.json or set ARCAVIN_SOURCE_SALES_READER_POLICY for the SALES environment source. Keep the existing table allowlist and use a database account restricted to the same data.

```json
{"operations":["read","snapshot","transfer"],"columns":["id","title"],"max_rows":5000,"max_bytes":4194304}
```

An explicit column list requires an explicit projection. Discovery, relationship enumeration and all-column requests are denied under that restriction. Other permissions include discover, relationships, incremental and pair. Pair snapshots also require snapshot. Limits apply per result or capture, including unchanged rows. These are delivery limits. Query cost and cumulative traffic still need separate controls. Existing sources without a policy retain protocol limits. Configure and verify policy before connecting sensitive data.

Use different database users, password files and passwords for readers and writers. Restart after rotating either credential so the startup checks run again. Keep publishing disabled unless needed. The same agent process can read both credentials when both are present. Use separate hosts or processes where isolation is required.

## Certificate checks and offline recovery

Run these commands from the release checkout with Node 24 on the corresponding host. Schedule both checks daily in the host monitoring system and alert on nonzero exit. Exit 2 warns within 30 days and exit 1 indicates invalid input or dates. Startup checks the agent certificates too. Confirm the CA and identity against the deployment inventory before rotation.

```sh
node ops/homelab/agent-security.mjs check "$AGENT_DIR"
node ops/homelab/agent-security.mjs check "$SITE/gateway" gateway
```

Use the [agent rotation procedure](agents.md). Confirm the old identity is refused, the new identity can poll and revocation prevents queued work. Replace compromised credentials separately.

Keep the agent recovery key in independent offline custody outside the agent directory. Use an absolute path for each variable. When the manager backup key is available the tool rejects matching key bytes. Never transfer the manager key to the agent for comparison.

```sh
export ARCAVIN_AGENT_BACKUP_KEY
node ops/homelab/agent-security.mjs keygen "$ARCAVIN_AGENT_BACKUP_KEY"
node ops/homelab/agent-security.mjs backup "$AGENT_DIR" "$ARCHIVE"
node ops/homelab/agent-security.mjs restore "$NEW_DIR" "$ARCHIVE"
```

Generate the key once. Use a new archive path and a nonexistent restore directory. The host encrypts an allowlist of endpoint, public CA, file references and JSON source policy using AES-256-GCM. Treat restored files as sensitive. Recreate environment sources, writer configuration and secrets separately. Review permissions, issue a new certificate and enroll again before reconnecting. No database contents, identity keys, enrollment tokens or environment files are copied.

## Local results on 2027-01-02

The candidate passed 57 Rust tests, Clippy and the application build checks. The three-connector run passed 1,088 API assertions and 48 authenticated transport assertions plus TLS rejection checks. The PostgreSQL transfer suite passed 167 API assertions and the mirror pair suite passed 148. The suites overlap. The automation fixture verified script limits, scope, rollback and revocation. Disposable certificates triggered the expiry warnings and a wrong recovery key produced no restored directory. CI, release, live rollout and independent assessment remain outstanding.

## Validation

Use disposable Compose fixtures built from the same revision. Run the Rust workspace tests for policy rejection and credential separation, then run the following checks.

```sh
npm run test:agent-security
npm run test:agents
npm run test:sync:postgres
npm run test:sync:pairs
npm run test:connectors
node scripts/identity-smoke.mjs --automations
```

Inspect the [gateway denial tests](../scripts/agent-checks.mjs), [offline recovery checks](../scripts/agent-security-checks.mjs) and [script checks](../scripts/script-checks.mjs). Validate the release again in Linux CI and rehearse a site upgrade and recovery before rollout. Confirm the live role, credential mounts, certificate notifications and source policies on each host. Track each stage in the [dashboard](security-dashboard.html).
