# P3-11 · Deployment acceptance

## Acceptance results

The Phase 3 test suite covers interface authoring, publishing, permissions, durable automations, signed deliveries and isolated scripts. Tests that change permissions or execute actions use disposable data.

| Area | Evidence |
|---|---|
| Recovery | The database crash test returned unavailable while storage was down and recovered without restarting the API. Restore rejected a corrupted archive, a wrong key and an initialized target. |
| Automation quarantine | Restored rules were disabled. The queued script and pending, sending and retrying webhook deliveries were cancelled. Starting the isolated worker left those actions cancelled. A separate new script ran successfully. |
| Authorization | Group and direct audience changes, underlying field and view restrictions, rollback and withdrawal passed. Demoting an owner denied history and prevented a queued update. The editor cleared saved and unsaved code on the next permission poll. |
| Script safety | Read scope, dry runs, revision checks, atomic rollback, resource limits, loop prevention and the 25-record cap passed. The runner was network-disabled and used a read-only root filesystem. |
| Delivery | An isolated HTTPS fixture verified signatures and stable retry keys. Redirect rejection, expiry, attempt limits, credential revocation and destination restrictions passed. |
| Browser | 59 Chromium checks and 27 targeted checks across Chromium, Firefox and WebKit passed. The two sets overlap. The real API and database workflow also passed 410 API assertions and exercised a view-only account with access revoked during use. |

The targeted matrix includes publication, rollback, form conflicts, linked collections, narrow layouts, permission loss and automation editing. Automated accessibility checks include the publication panel, webhook and script controls, and run history. These checks do not establish conformance or cover physical mobile keyboards and screen reader announcements.

## Production bundle measurements

Five fresh Chromium contexts used the production assets with synthetic responses in memory. Medians describe local browser work, excluding server and network latency. The entry JavaScript was 89,561 gzip bytes and the scripts requested through grid display totaled 127,158 gzip bytes.

| Exercise | Median |
|---|---:|
| First grid layout, 100 rows and 16 fields | 93 ms |
| Insert 12 characters in an active cell | 4 ms |
| Open a 100-record interface | 98 ms |
| Display 100 run history entries | 49 ms |

The section timers start at the navigation click and stop after the final row has layout. See [all five samples](evidence/p3-11/performance.json).

## Deployment verification

Migration 28 passed first on an isolated restore. A synthetic table with one row produced a dry-run count of one on the release runner. The upgrade used a fresh encrypted off-host backup, a separate cutover archive and a comparison of existing records and metadata before and after migration. Both backup sets taken before and after the release passed an isolated restore.

The deployed Studio assets matched the release manifest. Readiness returned success and the unauthenticated identity endpoint returned HTTP 401. The remote agent reconnected. Both existing mirrors retained their 15-minute schedules and 35-minute freshness limits. The source comparison matched 35 series, 55 volumes and 55 links.

The live runner uses network mode `none`, a read-only root filesystem, a 192 MiB memory limit and no Linux capabilities. The webhook dispatcher remains disabled. Script execution and webhook delivery tests used fixtures. No operational automation was created during acceptance.

## Repeat the checks

Use a disposable development stack and the [development setup](development.md). Install compatible browser engines with `npx playwright install chromium firefox webkit`. Run the commands sequentially because the frontend development server holds a project lock. The real-browser workflow regenerates its fixture screenshots.

```sh
npm run check
./scripts/cargo.sh fmt --all -- --check
./scripts/cargo.sh clippy --workspace --all-targets --locked -- -D warnings
./scripts/cargo.sh test --workspace --locked
npm run test:browser
npm run test:phase-three:browser
node scripts/studio-performance.mjs

docker compose build api
docker compose up -d --wait database
npm run test:migrations
npm run test:accounts
npm run test:acl
npm run test:automations
npm run test:formula:browser

npm run build:homelab
npm run test:homelab
```

The homelab test exercises local disposable projects on loopback. It deliberately interrupts the fixture database. It does not deploy a release. After a real restore, keep rules paused until the owner, permissions, proposed writes and external delivery history have been reviewed. See the [runner guide](scripts.md) and [webhook guide](webhooks.md).
