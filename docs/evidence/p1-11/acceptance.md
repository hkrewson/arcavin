# P1-11 local acceptance

The single-host acceptance suite passed on a local ARM64 Docker engine. The manager, recovered manager and remote agent used separate Compose projects. The remote project connected to the manager edge network and reached its PostgreSQL fixture on a second, private network. The test used a temporary CA for agent mTLS and an isolated plaintext connection to the synthetic source. This covers the CI fallback. Physical two-host acceptance remains open.

## Reproduce

Use a disposable development stack, Node 24 and the repository browser prerequisites in [development](../../development.md). Follow [CI](../../../.github/workflows/ci.yml) for the full sequence. The following commands cover the local acceptance checks with the development stack already built and running. Run browser suites sequentially. Concurrent frontends failed to start reliably in this rehearsal.

```sh
./scripts/cargo.sh fmt --all -- --check
./scripts/cargo.sh clippy --workspace --all-targets --locked -- -D warnings
./scripts/cargo.sh test --workspace --locked --jobs 2
npm run check
npm run test:browser
npm run test:smoke
npm run test:migrations
node scripts/identity-smoke.mjs --managed --formula --jobs --live-browser --browser --formula-browser
npm run test:sync:browser
npm run test:mcp
npm run test:relationships
npm run test:studio
npm run build:homelab
npm run test:homelab
```

The homelab test requires free loopback ports 19443 and 19444. It kills only its randomly named test database. CI also runs the older development outage check, which stops the shared development database briefly. The local run used the isolated crash test instead. The installed browser used the ARCAVIN_CHROMIUM_PATH override.

## Observations

| Area | Result |
|---|---|
| Build and interface | Strict lint, formatting, 21 Rust tests, contract and TypeScript checks, release builds and 28 browser tests passed. |
| Upgrade | A populated migration 2 fixture used the original SQL files and reconstructed migration ledger. A deliberate object conflict interrupted migration 3. Its backfill rolled back, the row retained revision 7, and two subsequent migrations preserved the dataset mapping, historical receipt and calculation job. |
| Schema mismatch | A modified checksum blocked migration, readiness, authenticated reads and writes. An extra failed migration blocked authenticated reads and one-shot synchronization. Restoring the ledger recovered access with the previous workspace revision intact. |
| Durability | The managed, formula and worker suite passed 579 API assertions, including concurrent workers, killed-worker lease recovery, superseded calculations, rollback and restart. The browser preserved open drafts. |
| Identity and service boundaries | Restricted source and application roles, read-only container roots, dropped capabilities, non-root users, no privilege escalation, hidden database/API/worker ports, token revocation and secret redaction passed. The MCP suite passed 292 API assertions with HTTP error parity and cross-transport retry checks. |
| Synchronization and relationships | The mirror browser suite passed 265 API assertions, relationship suite 371 and Studio suite 284. These counts include overlapping setup checks. Transport tests included 23 authenticated assertions and TLS rejection cases. |
| Crash and restore | After a forced database stop, HTTPS readiness and authenticated access returned 503. The original API process recovered. Replaying an acknowledged create returned the same record and left one row. Encrypted recovery rejected an occupied site, a wrong key and a tampered archive. The restored site rejected old credentials, completed local work and kept remote work paused. |
| Remote import | After verifying quarantine, a newly enrolled agent published two known source records through the recovered deployment. The interrupted job and absent row in the archive were synthetic. |

One small-fixture run returned a readiness failure in 3 ms after the database was down. Twenty sequential authenticated HTTPS reads of one local record had a median of 2.1 ms and a 95th percentile of 4.1 ms. The interval from starting the restore command through successful HTTPS read/write verification was 13 seconds with cached images, a prepared target and certificates already in place. These observations exclude off-host transfer and operator work. They do not establish recovery objectives or throughput under load.

## Site acceptance still required

1. Follow the [deployment runbook](../../homelab.md) on the intended manager and a separate source host. Verify client trust, DNS, firewall reachability, agent certificate validation and a TLS-verified source with a read-only role.
2. Import a noncritical representative table. Verify keys, exact values and local annotations. Disconnect the agent during a refresh, confirm the prior publication remains visible, then reconnect and reconcile.
3. Choose recovery point and recovery time objectives, key custody, backup frequency and retention. Copy an encrypted archive off-host and recover it on an isolated replacement. Measure total elapsed time and compare the latest recovered write with the source cutoff.
4. Review grants and rotated credentials, then authorize each source individually. Check resource usage, available disk and sustained operation before accepting valuable data.

The current scope is a single workspace and active human owner for recovery, PostgreSQL sources, inward snapshots of at most 1,000 rows and 512 KiB, table-level permissions and one-to-many relationships. General user scripts, outbound sync and high availability remain outside this milestone.
