# P11-01 · Separate source reads in a paired publication

A single publication can show a combination that never existed in the source. The starting state was North with one 100-page volume. One committed edit renamed the series to South and added a 40-page volume. No committed state contained North with two volumes or South with one.

## Results

On December 31, 2026, all eight local cases reproduced the gap with separate reads. Studio correctly labeled both mirrors “Published together” in each [series-first](evidence/p11-01/postgresql-edit_series-edit-series-mixed.csv) and [volumes-first](evidence/p11-01/postgresql-edit_volumes-edit-volumes-mixed.csv) case. That label describes warehouse publication only.

| Source change | Series first | Volumes first | Writer elapsed in each order |
| --- | --- | --- | --- |
| PostgreSQL transaction | North · 2 volumes · 140 pages | South · 1 volume · 100 pages | 78 ms / 78 ms |
| MySQL transaction | North · 2 volumes · 140 pages | South · 1 volume · 100 pages | 40 ms / 43 ms |
| SQLite transaction | North · 2 volumes · 140 pages | South · 1 volume · 100 pages | 1 ms / 1 ms |
| SQLite file replacement | North · 2 volumes · 140 pages | South · 1 volume · 100 pages | 1 ms / 1 ms |

All edits completed within the lock limits. Elapsed times include fixture overhead and are specific to this run. All eight staged failures returned `run_expired` and preserved both published run IDs, checkpoints and report values. Every fresh publication showed South with two volumes and 140 pages.

The suite passed 866 API assertions including shared identity checks. All 32 CSV downloads matched the reports across 64 member runs. The run used disposable memory-backed database storage and cached Chromium via `ARCAVIN_CHROMIUM_PATH`. No production behavior changed. The [next step](phase-11.md#delivery-order) is to negotiate snapshot support with the agent.

## How to reproduce

Use Node.js 24, Docker Compose and Playwright Chromium with a disposable development stack.

```sh
docker compose up -d --wait database source
docker compose build api
npx playwright install chromium
npm run test:sync:pair-baseline
```

The [fixture](../scripts/pair-baseline.mjs) uses a fresh pair per case because mirrors can retain rows that disappear from the source. The worker queues both jobs with the test agent stopped. A database session locks the second pending job. The restarted agent skips that job and completes the first. A separate writer commits the edit before the session releases the second job. For SQLite replacement the writer edits a copy and renames it over the original file. The agent has its usual read-only access.

A trigger in the disposable metadata database times the job leases and completions. These events bound each source read. The writer samples the same database clock before and after the edit. Source lock waits are limited to two seconds. A failed write fails the test and logs its elapsed time.

## Reading the evidence

The [manifest](evidence/p11-01/baseline.json) follows the initial publication, the mixed publication, an intentionally failed refresh and a fresh publication for each case. The command writes a new manifest and browser downloads to `.local/p11-01/`.

- `reads` lists events in dispatch order. The first completion precedes `writer.start` and the next lease follows `writer.committedBy`. These timestamps bound the edit.
- `attemptRuns` and `attemptCaptures` list series then volumes regardless of read order. `parentId`, `childId` and `captures` identify what readers actually saw. The CSV carries mirror capture and publication times. Its publication ID identifies the dashboard interface.
- `checkpointBefore` and `checkpointAfter` cover both mirror publication IDs, timestamps and per-record checkpoint rows. The test expires one staged member and checks that the previous publication and checkpoints survive.
- The [report checks](../scripts/mixed-reports.mjs) verify the North and South filters, underlying records, grouped page sum, dashboard count, doubled page total and corresponding CSV. A future shared snapshot established before this edit should return North with one volume in both orders. The next fresh snapshot should return South with two.
