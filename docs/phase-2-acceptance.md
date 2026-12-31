# Phase 2 acceptance · P2-11

## Reproduce

Use the [development setup](development.md) and a disposable development stack. Build the current images before starting. The suite creates a separate database, generates its own credentials, binds a temporary API to loopback and restarts only that API. It removes the fixture on exit. The load check also runs in CI.

```sh
docker compose up -d --build --wait database api
npm run check
npm run test:csv
npm run test:phase-two
npm run test:accounts
npm run test:acl
npm run test:jobs
npm run test:sync
npm run test:connectors
npm run test:relationships
npm run test:migrations
```

## Acceptance criteria

The [load check](../scripts/phase-two-checks.mjs) times complete requests including JSON decoding against a managed table with one short text field. The ceilings below catch large regressions on a small installation. They are provisional test budgets. They do not predict browser rendering, large attachments, complex formulas or sustained multi-user capacity.

| Workload | Samples | p95 ceiling |
|---|---:|---:|
| Create 200 rows per transaction | 5 | 5,000 ms |
| Read 100 rows, four requests at a time | 40 | 1,500 ms |
| Export 1,000 rows | 5 | 5,000 ms |

Use the nearest-rank percentile, which selects the slowest sample for five observations. A 1,001-row export must fail without returning a partial result. A stale revision on the final target of a 200-row update must leave every value and revision intact. After restarting the API, replaying a committed request must return the original IDs. The complete export must still match all 1,000 unique IDs, values and revisions.

Anonymous export and receipt replay must fail. Reusing a request ID with a different payload must fail. Run the access suite alongside this check for restricted exports, denied batch edits, groups, derived fields and saved views. Use the job and synchronization suites to check interrupted work and stale data handling.

## Release procedure

Follow the [homelab runbook](homelab.md). Restore an encrypted backup on an isolated site, verify paused mirrors and credential quarantine, and exercise the acceptance workload only there. Before promotion, confirm no sync is in flight, pause writes and verify a new archive. Compare account, grant, mirror, source and sync history fingerprints across the restart. Check HTTPS readiness, authentication, agent heartbeat and the served Studio assets. Download the new off-host set and verify an isolated restore. Keep site-specific backup identifiers in the private operations log.

## December 18, 2026 rehearsal

The local development fixture measured 24 ms for batch creation, 10 ms for page reads and 13 ms for export at p95. On the isolated restored host over loopback HTTPS, the same workload measured 134 ms, 41 ms and 79 ms respectively. Both runs passed the overflow, stale-write rollback, authentication and post-restart replay checks. The isolated host also passed the mirror checkpoint, saved view, relationship, formula, organization, agent and fresh account recovery checks. No schema or runtime changes were required.
