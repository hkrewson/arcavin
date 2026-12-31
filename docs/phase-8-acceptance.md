# P8-11 · Larger sync deployment acceptance

## Release decision

Keep larger transfers off by default. The release unit is Studio, API, gateway, worker and migrations through **48**. An existing protocol 2 agent can keep refreshing standard mirrors during rollout. Upgrade the agent and verify its latest authenticated offer before requesting a large run. The rehearsal used disposable sites. The subsequent homelab deployment enabled all three manual connector options at the owner's request.

## Homelab deployment

Deployed alpha78 on December 30, 2026. The live API, worker, script worker and gateway use the verified server build. Studio runs alpha78 and the remote reader runs agent78. The existing script runner, TLS routing, source permissions and schedules were preserved.

- A fresh encrypted alpha77 archive passed the two-site rollback rehearsal. With sync idle and writers stopped, a second encrypted archive passed decryption, archive parsing and checksum verification. The migration advanced from 41 to 48. Data fingerprints matched across the migration before services resumed.
- All 27 Studio assets matched over HTTPS. Readiness passed and an anonymous sync health request returned HTTP 401. The agent resumed polling with transfer version 1, incremental support and all three connector offers.
- PostgreSQL, MySQL and SQLite are enabled for owner-requested large transfers. Both 15-minute schedules still use standard limits. The third mirror remains manual. The deployment did not change source allowlists or start a large run on live data.
- A fresh alpha78 backup restored to an isolated site. Both catalog grouping paths matched 35 series, 55 volumes and 48,143 pages. The filtered group returned six volumes and 4,485 pages. Temporary restore sites were removed. The pre-upgrade and post-upgrade encrypted archives remain on the deployment host.

See the [Phase 9 plan](phase-9.md) for proposed scheduled large refreshes.

## Supported limits

| Connector | Single primary key | API opt-in | Source requirements |
| --- | --- | --- | --- |
| [PostgreSQL](postgres-snapshots.md) | Signed integer or native UUID | `ARCAVIN_POSTGRES_SNAPSHOTS` | Read-only, repeatable-read snapshot. Capture can time out after eight seconds, with three seconds per statement and one second for lock acquisition. |
| [MySQL](mysql-sqlite-snapshots.md) | Integer | `ARCAVIN_MYSQL_SNAPSHOTS` | InnoDB, verified TLS, restricted reader and repeatable read. DECIMAL travels as exact text. |
| [SQLite](mysql-sqlite-snapshots.md) | Integer | `ARCAVIN_SQLITE_SNAPSHOTS` | Read-only, self-contained reporting file. Use TEXT for exact decimals. Replace closed files atomically inside the mounted directory. |

All three support a manual full snapshot and a [manual incremental refresh](incremental-transfers.md) after publication. Both read the entire projection. Each large run is bounded by **10,002 rows and 10,000,000 compact JSON row bytes**, 1,000 rows per batch, 512 KiB per frame, 4 KiB per source cell, 100 total fields including local fields, 16,000,000 logical staging bytes and a two-minute lifetime. Each mirror permits one active run. The [recovery policy](snapshot-recovery.md) allows up to three attempts and a 30-second idle lease. See [resource measurements](sync-resources.md) for observed memory, locks and disk allocation.

**Sync now and schedules retain the standard 1,000-row and 512 KiB result limits.** Do not rely on a schedule to keep a larger mirror current. Use a manual large run. The catalog exporter retains its own 1,000-row guard and column allowlist.

## Mixed versions and publication

The [integration rehearsal](../scripts/sync-acceptance.mjs) used the homelab agent66 image on a disposable local network with the candidate API, gateway and worker. It advanced due times on test mirrors only. The old agent published 35 rows on schedule. A large request returned HTTP 409 with `unsupported_transfer` and created no run. The candidate agent then published 10,002 PostgreSQL rows in 11 batches totaling 1,408,075 encoded bytes.

| Dashboard | Records | Initial total | After one source edit and failed standard refresh | After large incremental recovery |
| --- | ---: | ---: | ---: | ---: |
| All rows | 10,002 | 50,025,003 | 50,025,003 | 50,025,004 |
| Excluding the last ID | 10,001 | 50,015,001 | 50,015,001 | 50,015,002 |

Returning to the previous agent cleared the transfer offer. The next scheduled refresh of the small mirror updated one row and kept 34 unchanged. Its scheduled large-table refresh failed with `result_too_large`. The published run ID, both reports and a local annotation survived, and staging was empty. Restoring the candidate agent updated one row and retained 10,001 unchanged rows. Both final reports matched independent read-only totals. Legacy gateway response handling was checked with the protocol fixture.

### Publication timeout found during acceptance

PostgreSQL statistics collected while only the small mirror existed underestimated both inputs of the publication join as one row. The observed nested loop scanned by table ID and checked record IDs afterward. A refresh of 10,002 keys reached the five-second statement timeout. The [worker](../crates/managed/src/sync/storage.rs) now discourages nested loops within the transfer publication transaction. The statement timeout remains five seconds. The regression collects statistics after the first small publication and runs the same recovery sequence.

## Regression evidence

On December 30, 2026, all 52 Rust tests passed along with formatting, Clippy, generated API contract checks, TypeScript checks and the Studio build. The connector suite matched incremental results against independent full publications in 15 cases covering unchanged content, edits, disappearance, insertion and return across all three databases. The recovery and migration suites, three catalog tests and the two-session accessibility test passed. The [physical touch and screen-reader checks](sync-resources.md#studio-accessibility) remain open.

The [post-fix resource run](evidence/p8-11/resources.json) repeated full, unchanged incremental and cancellation cases with two simultaneous PostgreSQL mirrors at 10,002 rows and 10,000,000 encoded bytes each. Every pair reached 20,004 staged rows and cleared all rows, receipts and attempts. Peak publication worker memory was 17,956,864 bytes. These figures describe the local test environment.

## Encrypted restore and rollback

The final homelab rehearsal used one freshly encrypted alpha77 archive and two disposable databases. The verified Linux amd64 image IDs were `f81bf8fb38b1` for the corrected candidate and `50be29c606d0` for alpha77. The candidate migrated its copy from 41 through 48. The previous release restored its own copy at 41. Each API passed readiness, authenticated with a recovery credential, and verified three published mirrors with no missing or duplicate keys or unmatched links. Row and edit-history fingerprints matched. Schedules were paused, agents unenrolled and outbound work quarantined. No active sync runs or staged rows remained. The candidate also had zero attempts and batch receipts.

The read-only source and reporting file agreed on **35 series, 55 volumes and 48,143 pages**. Both restored APIs matched every series ID, volume count and page subtotal using the volume foreign key and again using the parent relationship. A filtered group returned six volumes and 4,485 pages. Temporary views existed only on the isolated restores. The temporary archive, sites and volumes were removed after comparison.

## Repeat locally

Use the [development prerequisites](phase-8-baseline.md#repeat-the-checks), Docker support for the previous image architecture and a local copy of the previous agent image.

```sh
docker compose up -d --wait database source
docker compose build api
ARCAVIN_PREVIOUS_AGENT_IMAGE=arcavin-homelab:agent66 npm run test:sync:acceptance
npm run test:sync:incremental
```

## Repeat the archive rehearsal

1. On the source host, run `python3 -B ops/homelab/catalog_digest.py "$SOURCE_DB" "$REPORT_DB"` from the staged checkout. The [comparison](../ops/homelab/catalog_digest.py) checks per-series page totals and emits only the digest of ordered groups. Supply that value as `EXPECTED_DIGEST` to the rehearsal host. If the catalog changes, compare matching snapshots again.
2. With the current deployment wrapper and its external backup key, run `./lab backup "$ARCHIVE"` to a new absolute path. Verify the encrypted archive checksum. Retain the original archive and key independently through any cutover.
3. From the candidate checkout on the host, set `ARCAVIN_BACKUP_KEY` to the key file path. Use distinct locally built server images. The [rollback harness](../ops/homelab/rehearse-rollback.sh) creates and removes isolated sites. The [catalog check](../ops/homelab/check-catalog.mjs) runs when the digest is supplied.

```sh
export EXPECTED_DIGEST ARCAVIN_BACKUP_KEY
bash ops/homelab/rehearse-rollback.sh "$ARCHIVE" "$CANDIDATE_IMAGE" "$PREVIOUS_IMAGE" phase-eight
```

For a later live switch, drain sync work and stop writers before taking the final archive. Verify the archive, upgrade matching services and compare fingerprints before resuming writes. The [homelab Compose file](../ops/homelab/compose.yaml) forwards the three opt-ins to the API only. Start with a disposable manual mirror. To revert, disable new large starts, drain active transfers, quarantine outbound work and reconcile any writes made since the archive. Restore the pre-upgrade archive to a fresh database for the previous release. Never attach the migration-41 server to the migration-48 database.
