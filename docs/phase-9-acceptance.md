# P9-11 · Scheduled refresh deployment acceptance

## Rollout decision

Alpha79 was superseded by [alpha80](phase-10-acceptance.md#homelab-deployment). Keep the worker limit below and require explicit owner selection for each larger schedule. The [physical VoiceOver retest](schedule-resources.md#physical-phone) covered timeout, retry and cancellation focus in the updated Studio build. Alpha79 still uses the original prompt.

## Homelab deployment

Deployed December 30, 2026 local time. The API, gateway, worker and script worker use server `cca59163a93f`. Studio uses `ed05f780cf3c` and the remote agent runs agent79. The existing script runner, TLS routing and source permissions stayed in place.

- The first cutover shell exited after the final encrypted backup at schema 48. With writers still stopped, the resumed script verified the archive and data fingerprints before migrating through 50. The data comparison passed before services resumed. The alpha78 images, previous configuration and final archive remain available for rollback.
- HTTPS readiness passed. All 27 served Studio files matched the release hashes. Anonymous sync health access returned HTTP 401. The agent reported incremental support and all three snapshot connectors.
- Manual large refreshes remain enabled for PostgreSQL, MySQL and SQLite. Both API and worker have `ARCAVIN_LARGE_SCHEDULES=false`. The two 15-minute standard catalog schedules published 35 and 55 rows at 19:45:29 and 19:45:39 local time with zero missed intervals. The third mirror remains manual.
- A fresh encrypted alpha79 backup passed checksum verification and restored in isolation. The restored API matched the source and reporting file on 35 series, 55 volumes and 48,143 pages. Both grouped exports matched source ordering. The largest group contained six volumes and 4,485 pages.

The [Phase 10 plan](phase-10.md) addresses the interval between related publications.

## Measured operating limits

Keep the worker limit of **one active large scheduled transfer per database**. The [two measured passes](schedule-resources.md) recorded 33 publications. A three-row standard mirror published in 566–733 ms alone and 4,982–5,113 ms alongside two large full schedules. The highest observed worker peak was 23,138,304 bytes. Large source lock samples including adjacent observations spanned up to 37.316 ms. Allow storage for retained pages, indexes and WAL beyond logical staging. These accelerated PostgreSQL measurements do not establish limits for other hosts or connectors.

The [Phase 8 limits](phase-8-acceptance.md#supported-limits) still apply. A large refresh accepts at most 10,002 rows and 10,000,000 compact JSON bytes across the full projection, including unchanged rows. Each mirror allows one active run, up to 16,000,000 logical staging bytes, three attempts and a two-minute run deadline. An incremental schedule needs a compatible published large full snapshot. A compatible agent must have polled within 30 seconds.

## Encrypted upgrade and rollback

The rehearsal used the Linux amd64 server candidate `cca59163a93f` and alpha78 `f81bf8fb38b1`. A fresh encrypted alpha78 backup passed checksum verification. The [rollback harness](../ops/homelab/rehearse-rollback.sh) restored it twice into isolated databases. The candidate applied migrations 49 and 50. Alpha78 opened its own schema 48 restore. The APIs passed readiness and recovery authentication. Both reported three published mirrors with no missing keys, duplicate keys or unmatched links.

Row and edit-history fingerprints matched across restores. So did the saved intervals, methods, publication IDs and timestamps. All migrated schedules defaulted to standard with no invented scheduling history. Restores had no enabled mirrors, due timestamps, enrolled agents, active sync runs, staged rows, attempts or batch receipts. Outbound work stayed quarantined. A separate migration test verified preservation of existing schedule authorizations during an ordinary upgrade.

## Existing catalog

Read-only source and reporting snapshots agreed on **35 series, 55 volumes and 48,143 pages**. Both restored APIs matched the ordered per-series counts and page totals through both the foreign key and parent relationship. The largest group contained six volumes and 4,485 pages. Temporary views existed only in the isolated restores. The exporter, read-only mounts, reporting-file guard and live schedules were unchanged.

## Mixed agents and consecutive intervals

A disposable source contained 10,002 PostgreSQL records. The candidate API, gateway and worker used a separate database and test certificates. The alpha78 agent published the initial large full snapshot. After switching to a pre-transfer alpha77 agent, the harness moved one disposable due time into the past. The worker recorded `schedule_agent_unavailable`, kept the prior publication and created no fallback run.

The harness then restored the alpha78 agent and saved a fresh one-minute large incremental schedule. It used real elapsed time for the next three intervals. Worker invocations ran around each due time. The agent changed to the candidate before the second interval. The test incremented the amount for ID 1 once. The full dashboard includes all records and the filtered dashboard excludes ID 10,002.

| Interval | Agent | Due to publication | Updated | Unchanged | Full total | Filtered total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | alpha78 | 2.954 s | 0 | 10,002 | 50,025,003 | 50,015,001 |
| 2 | Candidate | 2.878 s | 1 | 10,001 | 50,025,004 | 50,015,002 |
| 3 | Candidate | 2.830 s | 0 | 10,002 | 50,025,004 | 50,015,002 |

The [run timestamps and totals](evidence/p9-11/intervals.json) show exactly 60 seconds between due times. Each interval produced one scheduled publication, preserved the local note and left no attempts, batch receipts or staging rows. The fourth due time remained on the original cadence.

## Restoring the large schedule

The encrypted fixture archive passed its checksum and restored at schema 50. The API reported the large incremental method, a one-minute interval, the latest publication, 10,002 received rows, no schedule authorization and no next due time. Candidate Studio `ed05f780cf3c` served the application and readiness over HTTPS. Anonymous access to sync health returned HTTP 401.

The test gave the disabled mirror an overdue timestamp and ran one worker step with both large schedule and PostgreSQL transfer permissions enabled. The mirror remained disabled. The four original runs remained, with no new run, blocked decision or staging residue. The temporary databases, networks, encrypted copies and fixture key were removed after verification.

## Repeat the checks

Use a disposable checkout and isolated Docker project. The [schedule acceptance test](../scripts/schedule-acceptance.mjs) uses the development API, gateway and worker from the candidate. Supply a protocol 2 pre-transfer agent image and a transfer-capable alpha78 image built for the same host architecture. Allow three full minutes after setup for the real intervals.

```sh
set -euo pipefail
umask 077
docker compose up -d --wait database source
docker compose build api
export ARCAVIN_LEGACY_AGENT_IMAGE=arcavin-homelab:alpha77
export ARCAVIN_PREVIOUS_AGENT_IMAGE=arcavin-homelab:alpha78
fixture=$(mktemp -d)
export ARCAVIN_BACKUP_KEY="$fixture/key"
openssl rand 32 > "$ARCAVIN_BACKUP_KEY"
export ARCAVIN_ACCEPTANCE_ARCHIVE="$fixture/scheduled.arcavin"
npm run test:sync:schedule-acceptance
STUDIO_IMAGE="$CANDIDATE_STUDIO" bash ops/homelab/rehearse-schedule-restore.sh \
  "$ARCAVIN_ACCEPTANCE_ARCHIVE" "$CANDIDATE_IMAGE"
```

The [schedule restore check](../ops/homelab/rehearse-schedule-restore.sh) expects the synthetic single-workspace archive. It supplies a deliberately overdue timestamp only on that restored copy. Remove the temporary fixture and key after reviewing the results.

For the separate catalog rehearsal, use the [read-only comparison](../ops/homelab/catalog_digest.py) on the source host. Supply its digest as `EXPECTED_DIGEST`. Create a fresh encrypted backup with the deployed wrapper and verify its checksum. In a separate shell on the rehearsal host, use the external backup key belonging to that archive.

```sh
export ARCAVIN_BACKUP_KEY="$DEPLOYMENT_KEY_FILE"
export EXPECTED_DIGEST
bash ops/homelab/rehearse-rollback.sh "$ARCHIVE" "$CANDIDATE_IMAGE" \
  "$PREVIOUS_IMAGE" phase-nine
```

For any future cutover, drain work and stop writers before taking a final encrypted snapshot. Preserve the old images, settings, archive and key independently. Apply migrations through 50 with matching services and review the two catalog schedules before enabling large schedules elsewhere. To roll back, stop the candidate, reconcile intervening writes, and restore the verified pre-upgrade archive to a fresh database with alpha78. Review access, agent enrollment, outbound controls and each paused schedule before resuming. Never start alpha78 on schema 50.
