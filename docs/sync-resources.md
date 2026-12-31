# P8-10 · Resource limits and accessibility

## Two PostgreSQL mirrors

Two independent local agents (protocol 2, transfer version 1) read separate tables in one disposable PostgreSQL 17.7 database. Each held 10,002 integer-keyed rows totaling exactly 10,000,000 compact JSON bytes. Both transfers staged before either could publish. A single worker processed one job per invocation. The [measurements](evidence/p8-10/resources.json) cover one local pass per scenario.

| Scenario | Both staged after launch | Source A lock | Source B lock | Batches per mirror | Logical staging per mirror | Peak publication worker |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full | 721 ms | 31.9–36.4 ms | 45.5–49.9 ms | 20 | 12,145,570 B | 17,850,368 B |
| Unchanged incremental | 681 ms | 31.7–36.0 ms | 32.9–37.6 ms | 11 | 2,163,262 B | 7,393,280 B |
| Full then cancel | 709 ms | 28.0–33.1 ms | 44.5–48.7 ms | 20 | 12,145,570 B | No publication |

- The source sampler checked granted `AccessShareLock` entries in `pg_locks`. The ranges show the span of positive observations and the span including adjacent samples. The largest sampling gap was 2.62 ms. Both reads held locks together in 12, 5 and 11 samples respectively. Launch-to-staging includes container startup and polling. These measurements exclude publication time.
- Each fresh worker container reported its cgroup v2 `memory.peak`. Preparation peaked at 12,476,416 bytes across the six invocations. Each agent process reported at most 20,704 KiB resident via `VmHWM`. API, database and host memory are separate. Concurrent publication and sustained load remain unmeasured.
- Full staging grew from 635,336 bytes after one batch to 6,352,211 after ten. Both full attempts together used 24,291,140 logical bytes. Each mirror has its own [16,000,000-byte staging budget](snapshot-staging.md), including a 524,288-byte reservation for metadata. An unchanged incremental still visits every key.
- Each pair went from 20,004 staged rows to 10,002 to zero. Both terminal paths cleared batch receipts and attempts. Cancellation retained both prior publications. The staging relation including indexes grew from 24,576 to 59,056,128 bytes over three pairs and retained that allocation after cleanup. Plan for reusable database pages, indexes and WAL separately from logical limits.

A [second pass](evidence/p8-10/resources-repeat.json) also showed overlapping source locks in all three scenarios and zero live staging rows after each pair. The same workload ended with 32,800,768 bytes allocated. Neither observation establishes an upper bound on disk use.

Keep larger transfers opt-in. This sample establishes neither a host concurrency limit nor a resource estimate for other connectors, wider schemas or slower networks.

## Studio accessibility

The two-session [progress test](../scripts/sync-progress.mjs) used an isolated live API and the available Chromium 156 headless shell. After sign-in and table selection, Tab and Enter opened sync settings and started a large full transfer. Space opened the cancellation prompt. Dismissing it preserved focus. Keyboard type-ahead selected Failed in run history. Shift+Tab reached the incremental action, and Enter started it. After a simulated query timeout, keyboard navigation reached Retry sync in the synchronization overview. The retry published 10,002 rows.

Starting a run moves focus to Sync progress before the action disappears. Retry in the overview focuses its persistent heading. A polite status reports state and attempt changes independently of elapsed seconds. The second session confirmed cancellation by touch at 390 × 844. The browser accessibility tree exposed the named region, Cancel sync and Retry sync. Scoped axe checks reported zero violations and zero incomplete rules for [desktop progress](evidence/p8-10/keyboard.json), [touch progress](evidence/p8-10/touch.json) and [recovery](evidence/p8-10/recovery.json).

**Physical phone.** Safari on an iPhone displayed a static copy of the expanded sync panel with its Studio styles. The [portrait viewport and document](evidence/p8-10/phone.json) were both 402 CSS pixels wide. The progress section measured 346 pixels across and the Cancel sync control measured 102 × 40 pixels. The sample contained no credentials or API connection. Physical touch interaction and live actions remain unverified.

**Outstanding screen-reader check.** With a screen reader running against a disposable live mirror, navigate to Sync progress, confirm the mode and attempt are readable, and listen through a restart and a timeout. Check that time changes stay quiet, the error is discoverable, and focus remains useful after dismissing cancellation and retrying. Record the device, reader, browser and observed speech.

## Repeat locally

Use Node.js 24, Docker with Linux cgroup v2 and the project's Chromium installation. Set `ARCAVIN_CHROMIUM_PATH` to an installed compatible executable if needed.

```sh
docker compose up -d --wait database source
docker compose build api
npm run test:sync:resources
npm run test:sync:accessibility
```

The scripts write fresh measurements to `.local/p8-10/`. Review them before updating the evidence. To prepare a standalone sample for a phone, set `ARCAVIN_PHONE_FIXTURE` to an absolute HTML output path when running the accessibility test. Open that file on the device, collapse and reopen the disclosure, then check the panel width and control labels. The sample supports layout inspection only.
