# P10-10 · Paired refresh measurements and accessibility

## Workload

The [resource test](../scripts/pair-resources.mjs) runs three independent cycles followed by three paired cycles on an isolated PostgreSQL source and warehouse. The [first pass](evidence/p10-10/resources.json) and [repeat](evidence/p10-10/resources-repeat.json) each start with new databases. Both use the release build, two agents and one worker at a time.

- One agent serves a three-record standard mirror and two related 1,000-row mirrors. Every cycle changes all series titles and all volume references. The test verifies 1,000 updates per member, one scheduled full publication per table and no missed intervals.
- A second agent serves an unrelated large schedule with 10,002 rows and 10,000,000 encoded bytes. Each cycle changes one amount and performs a full transfer.
- The test advances the saved 15-minute schedules in the warehouse. Due times are one millisecond apart, with the large mirror first, then the parent, child and standard mirror. The pair shares the parent slot. The worker can admit a pair and an independent schedule on the same step.
- As in [Phase 9](schedule-resources.md), each step starts a worker container and waits for a large extraction to stage. Times include startup, polling and measurement overhead. Queue time ends at run creation. Publication time uses the server’s recorded finish timestamp, which PostgreSQL sets to the start of the publishing transaction. Readers see the changes after commit.

## Results

All 12 cycles published all four mirrors without missing an interval. The standard mirror finished sooner with paired dispatch in this fixture. Pairing took eight worker steps per cycle versus eleven for independent dispatch. That difference matters because this test starts a new container for every step. Independent cycles also ran first on both passes. These results do not predict the speedup on a continuously running worker.

| Workload | Standard queue wait (ms) | Standard publication (ms) | Later member finish (ms) | Highest worker peak (bytes) |
| --- | ---: | ---: | ---: | ---: |
| Phase 9, one large full schedule and standard mirror | 666–834 | 3,189–3,910 | — | 23,138,304 |
| Phase 10, same load plus independent mirrors | 2,033–4,226 | 5,232–7,457 | 4,688–6,904 | 22,126,592 |
| Phase 10, same load plus paired mirrors | 791–1,138 | 4,015–4,389 | 3,290–3,616 | 23,957,504 |

Keep the limit of one active large schedule. Stagger unrelated large work when standard freshness is important. The paired standard latency exceeded the Phase 9 one-large range and stayed below its two-large full range of 4,982–5,113 ms. Both Phase 10 workloads add 2,000 changed records to the one-large comparison.

- **Locks.** On PostgreSQL 17.7 the large source table’s sampled `AccessShareLock` spans ranged from 28.9 to 38.3 ms including adjacent observations, close to Phase 9’s 28.7–37.3 ms. Independent warehouse writes held each table’s `RowExclusiveLock` for approximately 143–177 ms. With paired publication the first table stayed locked through the second write, reaching 363 ms. The sampler saw both locks together in 62–71 samples per paired cycle and zero independent samples. Durations use the span from first to last positive observation and the surrounding two samples as lower and upper estimates. The largest warehouse sampling gap was 11.34 ms. Lock duration does not measure reader blocking.
- **Memory.** Each worker reports cgroup v2 `memory.peak`. The highest paired sample was about 0.8 MB above the Phase 9 one-large peak. Agent, API and database memory are separate.
- **Staging and cleanup.** Each large run used 20 batches and 12,145,570 logical bytes, matching Phase 9. The largest staged row sample was 10,002 rows and 11,608,290 bytes measured with `pg_column_size`. Both modes reached 2,000 related rows in staging. All cycles ended with zero staging rows, batch receipts and attempts. Allocated staging storage including indexes reached 60,776,448 bytes across repeated cycles. PostgreSQL retains pages for reuse. These samples exclude WAL and can miss short peaks.

## Studio checks

The [Studio test](../scripts/pair-studio.mjs) uses keyboard navigation and simulated touch at 375 × 812 CSS pixels. Dismissing the confirmation returns document focus to **Cancel pair refresh** and leaves the run queued. Starting a refresh, confirming cancellation or retrying focuses the status for that pair after Studio receives updated data. The test checks that focus remains there through publication. The test also checks retry, timeout, publication, both histories and unpairing. The [automated checks](evidence/p10-10/studio.json) cover the schedule preview, dismissed confirmation, repair controls and history. All five scans reported zero violations. The default history scroll area clipped older rows, leaving their contrast unresolved. A second scan removed only the height limit for the test and completed the contrast check with the original colors.

A separate WebKit 27.2 check used simulated touch on the Studio controls with a disposable PostgreSQL fixture. At 402 × 830 CSS pixels both pages stayed within 402 pixels. Dismissing cancellation left document focus on **Cancel pair refresh** and **Cancel sync** respectively. Confirming cancellation changed the pair status to cancelled, and retry progressed through staging to publication. The single mirror showed extraction on attempt one and then owner cancellation. The [individual browser test](../scripts/sync-progress.mjs) also passed the Phase 9 restart, timeout and retry flow.

### Physical phone checklist

The [physical observations](evidence/p10-10/phone.json) cover Safari on an iPhone 17 Pro at 402 CSS pixels with VoiceOver enabled. Both built Studio panels fit the viewport. A temporary page limited actions to disposable fixtures and kept workspace credentials on the host. No device identifiers, source records or audio were saved.

On the first run VoiceOver returned to **Cancel pair refresh** after dismissal and read the button. Confirming an action took the listener back to the panel heading and continued reading down the page. Studio now focuses the affected pair’s status. On retest the listener heard status announcements and Safari kept focus on the status through publication. The phone reported the final publication after the listener’s response, so its exact spoken wording was not separately confirmed.

For **Stock totals**, the test held the first attempt open for navigation, simulated a lease expiration and returned a source query timeout on attempt two. The initial cursor was hard to locate. VoiceOver read the manual sync section after a delay and announced the timeout. Retry published 10,002 rows. VoiceOver landed on **Manual · published** and resumed reading.

On a separate dismissal check Safari reported **Cancel sync** as focused while VoiceOver landed on the description of the full-table transfer setting. Studio now keeps the confirmation inline. The listener verified that choosing **Keep syncing** returned the VoiceOver cursor to **Cancel sync**. The keyboard and simulated touch tests also verified Escape, focus restoration and explicit cancellation. The first attempt was held longer in the disposable test to allow navigation. Production deadlines are unchanged.

#### Repeat the checks

Use a disposable workspace with VoiceOver on. Record the words heard, where the VoiceOver cursor lands and any clipped controls. Document focus and screen reader focus can differ.

1. In **Mirror pairs**, activate **Refresh pair**. Listen for both names and the queued state. Activate **Cancel pair refresh**, dismiss the confirmation and check the cursor before navigating. Open it again, confirm and listen for cancellation. Activate **Retry pair** and listen for publication.
2. On **Stock totals**, expand **Sync settings and run history** and activate **Start large full snapshot**. Check the cursor at **Sync progress**. Activate **Cancel sync**, choose **Keep syncing** and check whether VoiceOver returns to **Cancel sync**. Listen for the second attempt and source timeout. Retry and check the publication announcement and cursor.

## Reproduce locally

Run the following on a disposable development stack with the browser dependencies installed. Save each resource file before repeating. The performance suite runs separately from other workloads to limit timing interference.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:pair-resources
npm run test:sync:pair-studio
npm run test:sync:accessibility
```

The resource and Studio checks write to `.local/p10-10/`. The individual mirror checks use `.local/p8-10/`.
