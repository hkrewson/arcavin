# P9-10 · Scheduled refresh measurements and accessibility

## Operating recommendation

Keep one active large scheduled transfer across the database. Stagger large refreshes when a standard mirror has a tight freshness target. The standard mirror stayed eligible and published in every cycle. It took up to 5.113 seconds from due time to publication with two competing full schedules, compared with 0.566–0.733 seconds when running alone. These local samples do not establish a production latency guarantee or a safe higher concurrency limit.

## Repeated cycles

The [first pass](evidence/p9-10/sustained.json) and [repeat](evidence/p9-10/sustained-repeat.json) each used a fresh disposable PostgreSQL 17.7 source and metadata database. The repeat added three standard-only runs before the same workload. One agent served both large tables. A separate agent served a three-record standard mirror. Each large table held 10,002 rows and exactly 10,000,000 encoded bytes. Each group ran a full publication, an incremental publication after changing one amount per table, and an incremental publication with no changes.

| Large schedules | Method | Standard due to queue (ms) | Standard due to publication (ms) | Last large publication from due (ms) | Highest worker peak (bytes) |
| ---: | --- | ---: | ---: | ---: | ---: |
| 0 | Standard only | 104–162 | 566–733 | — | 8,310,784 |
| 1 | Full | 666–834 | 3,189–3,910 | 669–836 | 23,138,304 |
| 1 | One edit | 834–846 | 1,824–1,850 | 837–849 | 10,162,176 |
| 1 | Unchanged | 825–832 | 2,073–2,078 | 828–834 | 10,375,168 |
| 2 | Full | 1,198–1,236 | 4,982–5,113 | 2,814–2,834 | 20,594,688 |
| 2 | One edit | 1,036–1,040 | 3,159–3,205 | 2,609–2,639 | 10,133,504 |
| 2 | Unchanged | 700–859 | 2,906–2,978 | 2,332–2,442 | 10,096,640 |

The [test](../scripts/schedule-sustained.mjs) advances due times in the disposable database, placing the large mirrors first and the standard mirror last, one millisecond apart. It uses the saved 15-minute cadence and starts a fresh worker container for each step. It waits for an extracting large transfer to stage before measuring it and advancing the worker. Timings include container startup, agent polling, sampling and these waits. The measurements use server timestamps for due time, run creation and completion. They describe accelerated cycles, with no continuous long-duration soak. The repeat checked for exactly one new run per mirror per cycle. Both passes checked publication, missed intervals, incremental update counts, source totals and cleanup.

- **Source locks.** The sampler queries granted PostgreSQL `AccessShareLock` entries on the two large source tables. Across 18 captures the positive sample spans were 28.672–32.976 ms. Including adjacent samples gave 33.351–37.316 ms. The largest sampling gap was 4.982 ms. No sample showed both large reads holding locks together.
- **Worker memory.** Each worker reported cgroup v2 `memory.peak`. Peaks include preparation, publication and standard work. Agent, database and API memory are separate.
- **Staging.** Each full snapshot used 20 batches and 12,145,570 logical bytes. Incremental runs used 11 batches and 2,164,255 bytes with one edit or 2,163,262 bytes unchanged. Every cycle ended with zero staging rows, batch receipts and attempts.
- **Storage.** The first metadata database grew from 11,021,459 to 104,541,331 bytes. The repeat started at 10,988,691 bytes, reached 108,145,811 at a cycle boundary and ended at 67,218,579. The staging relation with indexes reached 49,954,816 bytes at a cycle boundary. Storage includes allocated pages and indexes. These samples exclude WAL and do not bound peak disk use between measurements.

## Reproduction

Run against an isolated development stack with the browser test dependencies installed. The resource test writes to `.local/p9-10/sustained.json`. Save each pass before starting another.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:sustained
npm run test:sync:accessibility
npm run test:sync:schedule-studio
```

## Studio accessibility

The [live browser check](../scripts/sync-progress.mjs) runs against disposable data. Chromium 156 keyboard navigation opened settings, started a large full snapshot, dismissed cancellation with focus on **Cancel sync**, filtered history, started an incremental transfer and retried a simulated query timeout from the overview. The retry published 10,002 rows. A second session confirmed cancellation through simulated touch at 390 × 844. The [schedule editor test](../scripts/schedule-studio.mjs) also exercised keyboard selection at 375 pixels, pause, resume and stale edits.

The sync status announces the trigger, size, method, state, attempt and error when present. The test checks that the status text stays unchanged while the elapsed clock advances, then changes on restart and includes the timeout reason. The estimated due time sits outside the schedule eligibility status so refreshing the clock does not change its text. Scoped axe checks recorded zero violations and zero incomplete rules for [keyboard progress](evidence/p9-10/keyboard.json), [touch progress](evidence/p9-10/touch.json) and [recovery](evidence/p9-10/recovery.json).

### Physical phone

Safari on a paired iPhone 17 Pro loaded the Studio sync panel with a live disposable PostgreSQL mirror. A temporary test page served the built panel with a restricted set of sync actions. Workspace credentials stayed on the host. The phone reported a 402 CSS pixel viewport and a 402 pixel document with the disclosure both closed and open. The expanded panel reported the published large full snapshot and its first attempt.

The [phone observations](evidence/p9-10/phone.json) show a manual full transfer entering attempt 1, restarting on attempt 2 after a simulated lease expiry, and reporting a simulated source query timeout. The retry published all 10,002 rows through the live agent. The document focused **Sync progress** after start and retry. In a separate session the phone confirmed cancellation of an extracting run and displayed **Cancelled by owner**. On a subsequent run, dismissing the prompt returned document focus to **Cancel sync**. The API still reported extraction, and the phone showed attempt 2. No credentials, source records, device identifiers or audio are included in the evidence.

The [Phase 10 physical retest](pair-resources.md#physical-phone-checklist) verified the timeout announcement and the return to **Manual · published** after retry. The original prompt sent VoiceOver to a transfer setting despite the browser reporting button focus. With the updated inline confirmation, the listener confirmed that **Keep syncing** returned VoiceOver to **Cancel sync**.
