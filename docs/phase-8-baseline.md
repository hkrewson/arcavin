# P8-01 · Inward sync capacity baseline

Measured 30 December 2026 against the current [inward sync limits](inward-sync.md#limits-and-mapping). The [case measurements](evidence/p8-01/baseline.json) contain aggregates only.

## Decision

Keep **10,002 rows and 10,000,000 serialized row bytes** as simultaneous qualification ceilings for the opt-in transfer work. Count UTF-8 bytes of the complete compact JSON row array before incremental filtering. Count array delimiters and separators once across batches. Keep the separate 524,288-byte limit on each message including metadata. Leave operational defaults at 1,000 rows and 512 KiB, subject to the connector checks below.

A narrow 10,002-row table fits the current byte budget. Just 132 wide rows can exceed it. P8-02 must account for both directions, including fingerprints and unchanged IDs. Validate the proposed total budget under concurrent load and interruption before enabling larger imports. These runs do not establish memory or disk requirements for a successful 10 MB import.

## Boundary results

Each source uses integer IDs and amounts from 1 through the row count and an ASCII text column. The fixture writer checks counts and sums in each source database. The agent has read-only access. A full run and an incremental run each exercise the same sequence, starting with three records and a local annotation.

Across **64 cases**, 42 published and 22 returned `result_too_large` as expected. Full and incremental runs agreed on every boundary.

| Fixture | Candidate bytes | PostgreSQL | MySQL | SQLite |
| --- | ---: | --- | --- | --- |
| 999 narrow rows | 40,155–40,196 | Published | Published | Published |
| 1,000 narrow rows | 40,197–40,238 | Published | Published | Published |
| 1,001 narrow rows | 40,239–40,280 | Rejected | Rejected | Rejected |
| 10,002 narrow rows | 418,287–418,328 | Rejected | Rejected | Rejected |
| 130 wide rows | 518,765–518,806 | Published | Published | Published |
| 132 wide rows, 64 bytes below 512 KiB | 524,224 | Rejected | Published | Published |
| 132 wide rows, 64 bytes above 512 KiB | 524,352 | Rejected | Rejected | Rejected |

Two extra tests per mode isolated the PostgreSQL reserve. Row objects totaling **520,192 bytes** published. Adding one byte to one cell failed. For this schema, 133 bytes of array punctuation and 410 bytes of metadata brought the successful full result to 520,735 bytes. Different column names, types and snapshot markers can change the overhead.

[PostgreSQL extraction](../crates/connectors/src/lib.rs) reserves 4,096 bytes for metadata while accumulating encoded row objects. [MySQL and SQLite](../crates/connectors/src/integer.rs) can accumulate up to 524,288 bytes of row objects. All three check the complete encoded result. Incremental extraction checks the full snapshot before moving matching rows into the unchanged list, then checks the resulting message again.

For the 10,002-row fixture, each database returned **50,025,003**. Excluding ID 10,002 returned **10,001 rows totaling 50,015,001**. These are source references for a future saved view. The current release rejects this import.

## Publication and recovery

For each rejection, the harness compares the published run ID, all mirror record metadata including checkpoint hashes and presence, warehouse values, local note and saved-view dashboard count and sum. It also checks that staging is empty after each terminal state. A subsequent 130-row refresh must publish successfully.

The unfiltered dashboard includes retained absent records. After reducing the table from 1,000 rows to 130, it still shows 1,000 records totaling 500,500. The harness independently checks the 130 present records totaling 8,515. This distinction also applies when the incremental sequence starts again at three records.

## Resource measurements

The development image ran Arcavin agent and connectors 0.1.0 with protocol 2. The disposable sources used PostgreSQL 17.7, MySQL 8.4.13 and a SQLite file written with SQLite 3.53.4. The agent binary included SQLite 3.54.1. The evidence identifies the image and the SQLite binding version.

The ranges and maxima below cover all attempts in each mode. Peaks in different columns may come from different attempts.

| Connector | Mode | Elapsed ms | Agent peak MiB | Worker peak MiB | Peak staging bytes | Peak request bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| PostgreSQL | full | 695–1,173 | 14.3 | 11.6 | 169,799 | 79 |
| PostgreSQL | incremental | 674–1,188 | 14.6 | 11.6 | 169,185 | 106,092 |
| MySQL | full | 686–1,168 | 14.4 | 11.4 | 169,799 | 78 |
| MySQL | incremental | 678–1,141 | 14.7 | 11.4 | 169,185 | 106,091 |
| SQLite | full | 700–1,229 | 14.7 | 11.9 | 169,799 | 76 |
| SQLite | incremental | 714–1,182 | 15.1 | 11.1 | 169,185 | 106,089 |

Repeating a 1,000-row snapshot without changes staged zero changed rows in incremental mode. The request still used 106,089–106,092 bytes and the response used 39,426–39,467 bytes. At the same per-key cost, 10,002 fingerprints alone would exceed 1 MB. This estimate motivates paging the checkpoint in P8-02.

- **Bytes** are compact UTF-8 JSON. The operation and result come from the persisted job, excluding HTTP and transport framing. The candidate uses the generated row array and the most recent successful snapshot metadata for that connector, excluding the incremental unchanged list. For failed attempts this is an estimate. Each successful full result must match its candidate exactly. A refusal returns a 42-byte error.
- **Elapsed time** spans creation through completion in the run ledger. It includes polling and disposable worker startup. Each case has one observation.
- **Agent memory** is the fresh agent process's Linux peak resident set. **Worker memory** is the highest cgroup memory peak across that run's one-shot worker containers. These figures include startup and exclude the database servers and API.
- **Staging** records the sum of PostgreSQL staging tuple sizes and the unchanged ID array size separately while staged. The empty array also takes space. These measurements exclude indexes, logs, job payloads and other metadata. Repeated text compresses well, so use varied payloads for later storage tests.

## Catalog regression

Compared read-only transactions on the current source and reporting file with a fresh encrypted backup restored into an isolated, quarantined alpha77 warehouse. Verified that mirrors were disabled, agents unenrolled and the delivery queue empty. The restored API reported a paused mirror with capture and publication times.

All **35 series, 55 volumes and 48,143 pages** reconciled. For each series, the source volume page sum matched the series page total. The ordered triples of series ID, volume count and page sum agreed across both databases and both dashboard groupings, by foreign key and related series ID. Neither grouping was truncated. Filtering to the largest group returned six volumes and 4,485 pages. The temporary site and backup were removed. No live mirror settings changed.

## Repeat the checks

Use the development Compose project with Node.js 24, Docker with Linux cgroup v2 and the [connector test prerequisites](phase-4-acceptance.md#repeat-the-checks).

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:capacity
```

The [capacity harness](../scripts/sync-capacity.mjs) uses disposable sources, an isolated workspace and a separate agent. It writes measurements to `.local/p8-01/baseline.json`. Review them before replacing the checked-in evidence. Repeat the catalog comparison separately using the [restore procedure](phase-7-acceptance.md) and current source values. The local suite requires no homelab access.
