# P10-01 · Independent publication baseline

On December 30, 2026, all six cases reproduced the mixed report on PostgreSQL, MySQL and SQLite. The local run passed 559 API assertions including shared identity checks. All 27 Studio downloads matched their related reports. The three deliberate schema failures returned `unsupported_schema`. The homelab was unchanged.

| Checkpoint | Published series | Volumes | Pages | North filter · volumes | South filter · volumes |
| --- | --- | ---: | ---: | ---: | ---: |
| Before edit | North | 1 | 100 | 1 | 0 |
| Child published, parent queued | North | 2 | 140 | 2 | 0 |
| Parent failed, retry case only | North | 2 | 140 | 2 | 0 |
| Parent staged | North | 2 | 140 | 2 | 0 |
| Parent published | South | 2 | 140 | 0 | 2 |

The [checkpoint manifest](evidence/p10-01/baseline.json) records parent and child publication IDs, filter counts, totals, parent state and the corresponding CSV filename. Compare the PostgreSQL [initial export](evidence/p10-01/postgresql-retry-before.csv), [failed parent export](evidence/p10-01/postgresql-retry-failed.csv) and [recovered export](evidence/p10-01/postgresql-retry-recovered.csv). The CSV publication row identifies the published interface. The two mirror rows carry timestamps. The run IDs come from the table API.

The local run used memory-backed database storage and a cached Chromium binary selected with `ARCAVIN_CHROMIUM_PATH`.

## How to reproduce

Use Node.js 24, Docker and the Chromium binary for the installed Playwright version. The [regression suite](../scripts/mixed-reports.mjs) uses the local API, gateway, agent, one-shot worker and Studio. The test writer changes disposable sources. The agent reads through its normal allowlist.

```sh
docker compose up -d --wait database source
docker compose build api
npx playwright install chromium
npm run test:sync:mixed-reports
```

The command writes a manifest and browser downloads to `.local/p10-01/`. Run IDs and timestamps vary on each pass. Compare the changes in publication IDs within each scenario.

## How the fixture works

Each case imports an existing foreign key from volumes to series. The first full refresh publishes North and one 100-page volume. One source transaction renames the series South and inserts a second volume with 40 pages. The test stages the child, queues the parent, then runs one worker step to publish the child. Stopping between worker steps makes the mixed state observable without timing races.

The delay case holds the parent first in the queue and then in staging. The retry case temporarily renames the mapped title column after the child snapshot is staged, lets the parent run fail, restores the column and submits a fresh parent run. The child needs no retry.

At each checkpoint the suite compares both published run IDs with the expected runs. A viewer opens a related grouped report, checks separate North and South equality filters on saved series views, and drills into the matching parent group to count volumes and sum pages. The filters apply to the parent views. The dashboard CSV contains the full grouped report. The browser waits for both publication timestamps in Studio and downloads the CSV, checking the label, sum, count and each mirror’s capture and publication times.

## Compatibility requirement

Keep the independent path available for mirrors that an owner has not paired. In this fixture the child publication ID must change once and remain stable through parent recovery. The parent publication ID must stay fixed through the delay, failure and staging, then change exactly once on successful publication.

[P10-09](mirror-pairs.md#p10-09--reports-and-exports) repeated this fixture with paired publication. The pending and failed runs kept North at one volume and 100 pages. Both publication IDs advanced together to South with two volumes and 140 pages. Each source capture retained its own timestamp.
