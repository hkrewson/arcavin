# P10-11 · Paired refresh release acceptance

## Rollout decision

Alpha80 enabled pairing on the API and worker. The [Studio update](#studio-update) preserves that configuration. The catalog uses one shared 15-minute interval. Manual large transfers remain enabled for PostgreSQL, MySQL and SQLite. Large schedules remain off.

## Homelab deployment

On December 31, 2026 UTC, the manager upgraded from schema 50 to 53 after isolated upgrade and rollback checks. A final encrypted alpha79 archive was verified with writers stopped. Data, grants, publication and schedule fingerprints matched across migration. The server and agent use build `f8dace6ccda2`. Studio `09f591fd6ec2` includes both [phone fixes](pair-resources.md#physical-phone-checklist) made after the isolated rehearsal. All 27 Studio files matched the build over HTTPS. Anonymous sync health and pair requests returned HTTP 401.

Both independent scheduled runs published at 06:00 UTC with zero missed intervals. The owner workflow paired Book series and Book volumes at 06:01 UTC, pausing both individual schedules and preserving both incremental methods. The unrelated manual mirror stayed independent. A manual refresh published both members at 06:01:57 UTC with one pair run ID and one publication timestamp. Studio showed the first shared slot due at 06:16:53 UTC.

Encrypted alpha80 backups taken before and after pairing passed checksum verification and isolated restore. Both grouped reports reconciled against the source and reporting file with 35 series, 55 volumes and 48,143 pages. [Phase 11](phase-11.md) proposes one source snapshot per pair refresh.

## Studio update

On December 31, 2026 UTC, the manager deployed the [new navigation](organization.md#studio-navigation) and [profile API](studio-accounts.md) on schema 53. The server image is `arcavin-homelab:alpha81` (`34b282ac67e4`). Studio runs `arcavin-studio:alpha81b` (`14e6982aca24`). The remote agent remains on agent80 because its executable matched the new build byte for byte.

The first switch reverted to alpha80 when the Studio runtime user could not read the static files. Use the corrected `lab.alpha81b` wrapper. The corrected image passed file checks as the runtime user and served the expected JavaScript over HTTPS before promotion. An isolated restore of the encrypted pre-upgrade backup reconciled both grouped reports. The final backup with writers paused was `alpha80-final-b.arcavin`. Its checksum and archive read passed. Data, account, access and schedule fingerprints matched after the switch.

All 29 Studio files matched over HTTPS. The sign-in screen loaded at 390 and 1440 pixels. Anonymous account and profile requests returned HTTP 401. Both catalog mirrors retained their shared 15-minute schedule with zero missed intervals. The agent resumed polling.

## Operating limits

A pair contains two idle standard mirrors in one workspace with a reviewed relationship, one source and one agent. Each member allows up to 1,000 rows and 524,288 encoded result bytes. Full and incremental methods can differ. A pair has one active run and either a manual trigger or a shared interval of 1–1,440 minutes. Two separate source captures publish in one warehouse transaction. The source can change between reads. Missing a slot does not create a backlog of retries.

Keep large transfers independent with one active large schedule per database. In [12 accelerated cycles](pair-resources.md), the standard mirror alongside the pair and one large schedule finished in 4.015–4.389 seconds. Paired worker memory peaked at 23,957,504 bytes. Allow for longer write locks on the first member, retained staging pages, indexes and WAL. These local PostgreSQL measurements are specific to the test workload.

## Upgrade and rollback

The verified encrypted alpha79 archive passed its checksum. The [rehearsal](../ops/homelab/rehearse-rollback.sh) restored it to two separate private sites on the Linux amd64 host. The candidate server `f8dace6ccda2` migrated schema 50 through 53. It created zero pairs and zero pair runs. Alpha79 `cca59163a93f` opened its own schema 50 restore. Both APIs passed readiness and recovery authentication. Row and edit history fingerprints, publication IDs, capture and publication timestamps, sync methods, saved intervals and schedule history matched. Neither site had active sync work, enrolled agents or enabled schedules.

Both restores matched the source and reporting digest recorded with that archive. The direct key and related series exports agreed on **35 series, 55 volumes and 48,143 pages**, including group order. The largest group contained six volumes and 4,485 pages. All three published mirrors passed key and link checks. This comparison covers the archived catalog. A future cutover needs a fresh source comparison.

## Three consecutive intervals

The [single-workspace run](evidence/p10-11/intervals.json) used PostgreSQL, a full parent and an incremental child. Each scheduled slot produced one pair run with one publication time for both members. The two dashboard exports grouped volumes by foreign key and by the related series ID. Each group, record count and page total matched a source join after every scheduled publication.

| Slot | Due UTC on December 31, 2026 | Due to recorded finish | Volumes | Pages |
| --- | --- | ---: | ---: | ---: |
| 1 | 05:20:17.457 | 1.609 s | 1 | 100 |
| 2 | 05:21:17.457 | 1.683 s | 2 | 140 |
| 3 | 05:22:17.457 | 1.598 s | 2 | 145 |

After slot one the source added a second series and a 40-page volume. The test started a manual paired refresh, waited for staging and expired the parent. Both members recorded `run_expired`. Both publication IDs stayed unchanged and the two reports still showed one volume and 100 pages. Slot two recovered automatically. A further five-page edit appeared in slot three. Due times remained exactly 60 seconds apart, with zero missed slots and no active work or staging after each terminal state. The fourth due time stayed on cadence.

## Encrypted restore with a staged pair

After slot three the fixture changed the second volume to 999 pages and started another manual refresh. The archive captured both reads staged with the one-minute schedule still configured. The [restore check](../ops/homelab/rehearse-schedule-restore.sh) passed on a temporary in-memory database and again on a disk-backed Linux amd64 site with the candidate server and Studio `6eabbe93ace9`. Both used the same checksum-verified synthetic archive.

[Restore quarantine](../ops/homelab/quarantine.sql) now preserves pair membership, switches the pair to manual, clears the shared clock and cancels unfinished reads. Both individual schedules remained paused. No agent remained enrolled and no schedule grant remained active. With pairing enabled, the API returned one manual pair and a worker step created no new runs. Five pair runs and 13 individual runs remained, including two restored cancellations. No staging rows, attempts or batch receipts remained. Both exports still returned 145 pages. HTTPS readiness passed and anonymous sync health returned HTTP 401.

Follow the [recovery procedure](homelab.md) before reauthorizing either member. Record the intended shared interval separately because restore clears it.

## Reproduce

Use disposable databases and the release build. The [acceptance test](../scripts/pair-acceptance.mjs) runs with a one-minute clock and writes timing and report data to `.local/p10-11/intervals.json`. Keep the fixture key and encrypted archive private and remove them after testing. Supply a built Studio image for the optional HTTPS check.

```sh
set -euo pipefail
umask 077
docker compose up -d --wait database source
docker compose build api
fixture=$(mktemp -d)
export ARCAVIN_BACKUP_KEY="$fixture/key"
openssl rand 32 > "$ARCAVIN_BACKUP_KEY"
export ARCAVIN_ACCEPTANCE_ARCHIVE="$fixture/pair.arcavin"
npm run test:sync:pair-acceptance
sha256sum "$ARCAVIN_ACCEPTANCE_ARCHIVE" > "$fixture/checksum"
sha256sum -c "$fixture/checksum"
STUDIO_IMAGE="$CANDIDATE_STUDIO" bash ops/homelab/rehearse-schedule-restore.sh \
  "$ARCAVIN_ACCEPTANCE_ARCHIVE" arcavin-dev-api pair
```

For the catalog rehearsal use a verified encrypted alpha79 archive, its matching external key and the matching [source and reporting snapshot digest](../ops/homelab/catalog_digest.py). The [rollback test](../ops/homelab/rehearse-rollback.sh) creates fresh sites and deletes only its temporary sites and volumes. For an actual cutover, retain a fresh pre-upgrade archive with writers stopped. Rollback restores that archive into a new site running alpha79. Reconcile any writes made after the archive before switching traffic.

```sh
sha256sum -c "$ARCHIVE.sha256"
export ARCAVIN_BACKUP_KEY="$ARCHIVE_KEY_FILE"
export EXPECTED_DIGEST="$CATALOG_DIGEST"
bash ops/homelab/rehearse-rollback.sh "$ARCHIVE" "$CANDIDATE_IMAGE" \
  arcavin-homelab:alpha79 phase-ten
```
