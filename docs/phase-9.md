# Phase 9 · Scheduled refreshes for larger mirrors

**[P9-01](phase-9-baseline.md), [P9-02](schedule-options.md), [P9-03](schedule-options.md#p9-03--authorization-and-readiness), [P9-04](schedule-options.md#p9-04--scheduled-full-snapshots), [P9-05](schedule-options.md#p9-05--scheduled-incremental-refreshes), [P9-06](schedule-options.md#p9-06--cadence-and-concurrency), [P9-07](schedule-options.md#p9-07--failure-cancellation-and-recovery), [P9-08](schedule-options.md#p9-08--studio-schedule-controls) and [P9-09](schedule-options.md#p9-09--health-freshness-and-repair) passed locally. [P9-10](schedule-resources.md) has local measurements and browser results. The [physical VoiceOver retest](pair-resources.md#physical-phone-checklist) verified the updated Studio controls. [P9-11](phase-9-acceptance.md) passed on isolated homelab copies.** [Phase 10](phase-10-acceptance.md#homelab-deployment) superseded the Phase 9 deployment. Owners can request a large full or incremental transfer on all three connectors. Homelab schedules still use standard limits, even after a successful large publication.

## Intended experience

An owner imports a 10,002-row table, checks its dashboard against the source and turns on a large incremental refresh every 15 minutes. Studio shows the next due time, the method the schedule will use and the last complete publication. If the agent goes offline, viewers keep seeing that publication and its timestamp. The owner can see why the refresh was missed, restore the connection and verify recovery without reconfiguring the mirror.

## Operating rules

- **Explicit opt-in per mirror.** Keep existing schedules on standard transfers. Keep the saved full or incremental method separate from transfer size. Require an owner to choose large scheduled transfers. A manual run never changes the saved schedule. Leave **Sync now** on standard limits and retain the two manual large actions.
- **First publication.** Require a successful compatible large full publication before enabling large incremental scheduling. A full schedule may establish its own baseline. Show the required action when the baseline is missing or incompatible. Never silently change the requested method.
- **Operator control.** Add a separate, default-off permission for large scheduled work. Check it alongside the connector setting in both API and worker. The three manual connector options enabled on alpha78 alone must never authorize a larger scheduled run.
- **Missed intervals.** Keep one active run per mirror. Skip elapsed slots, preserve the original cadence and avoid replaying missed intervals on restart. Distinguish a blocked schedule from a started run. An unavailable capability must leave the last publication intact and explain when the worker will check again.
- **Bounded work.** Retain the [Phase 8 limits](phase-8-acceptance.md#supported-limits). Measure queueing separately from the two-minute run deadline. Start qualification with one large scheduled extraction at a time and measure two before raising concurrency. Ensure standard refreshes can still run.

## Milestones

| ID | Deliverable | Acceptance check |
| --- | --- | --- |
| P9-01 | Scheduled baseline and failure reproduction | In an isolated workspace, reproduce a successful standard schedule and a failed scheduled refresh after a large manual publication. Verify cadence, publication ID, retained records, local edits and dashboard totals. Record results on all three connectors. |
| P9-02 | Saved schedule options | Add a versioned per-mirror transfer setting, migration, generated client and API validation. An alpha78 upgrade preserves existing schedules and grants. Reject stale edits and invalid combinations. Verify how an older client saving an unrelated change affects the new option. |
| P9-03 | Authorization and connector readiness | Check operator settings, the active owner or schedule grant, source scope, agent version, fresh connector offer and baseline. Recheck permission at publication. Exercise expired credentials, revocation, a disabled connector and an older agent. No blocked case can publish. |
| P9-04 | Scheduled full snapshots | Queue a durable transfer plan for a due mirror. Publish a first full snapshot and a second refresh through the worker on PostgreSQL, MySQL and SQLite. Check source counts, totals, stable record IDs and next due time. |
| P9-05 | Scheduled incremental refresh | Compare each incremental result with an independent full mirror. Cover no change, update, disappearance, insertion, return and invalidation of the baseline. Preserve annotations, links and revisions on unchanged records. |
| P9-06 | Cadence and concurrency | Race two workers, a manual request, a delayed agent and a settings edit. Verify a single active run, no duplicate publication, bounded pending work and no burst after downtime. Demonstrate that a small due mirror makes progress alongside a large one. |
| P9-07 | Failure, cancellation and recovery | Interrupt capture, staging and publication. Expire an attempt, rotate the agent and pause the schedule during a run. Reject late batches and verify cleanup. Demonstrate a successful later interval without changing the last good data during failure. |
| P9-08 | Studio schedule controls | Let owners choose size and method, preview eligibility and next due time, and pause or resume safely. Explain the difference between a one-time action and a saved schedule. Test stale settings in two sessions and confirm viewers cannot change them. |
| P9-09 | Health, freshness and repair | Show blocked or missed intervals separately from failed runs. Expose the last successful publication and the next recovery action. Recheck related reports and CSV with one delayed parent and a revoked viewer. |
| P9-10 | Sustained operation and accessibility | Measure repeated cycles with one and two large mirrors, including source locks, worker memory, staging, database growth and delayed standard runs. Repeat the [open physical touch and screen-reader checks](sync-resources.md#studio-accessibility) against live disposable data, plus keyboard and browser checks. |
| P9-11 | Deployment acceptance | Rehearse migration from alpha78, mixed agents, encrypted restore, rollback and paused schedules on restore. Run a disposable large schedule for three consecutive intervals, including an edit and a no-change cycle. Reconcile the existing catalog separately. Publish the measured operating limits and rollout decision. |

## P9-01 baseline criteria

Extend the [mixed-version checks](../scripts/sync-acceptance.mjs) using the [connector fixtures](../scripts/incremental-transfer.mjs). Use disposable clocks or adjust due times only in test databases. Read the [scheduler](../crates/managed/src/sync/worker.rs) and [manual transfer checks](../crates/managed/src/sync/mod.rs) together. The scheduler currently queues a standard run directly. Manual starts validate a connector offer and attach a transfer plan. Document the shared checks before changing either path.

| Fixture | Evidence to capture |
| --- | --- |
| 35 rows, one source edit | Two scheduled publications, one update, 34 unchanged rows and a future due time on the original cadence. |
| 10,002 rows with IDs and amounts 1 through 10,002 | Manual full publication totals 50,025,003. Excluding ID 10,002 gives 10,001 rows totaling 50,015,001. |
| Increment amount for ID 1 by one | The standard scheduled failure preserves both prior totals. A manual large incremental recovery produces 50,025,004 and 50,015,002. These are the targets for P9-05. |
| Fewer than 1,000 wide rows over 512 KiB | Verify the byte boundary independently from the row boundary and distinguish it from the 4 KiB cell limit. |

Record run mode, due time, start and finish, outcome, row and byte counts, resource peaks and cleanup. Keep row contents and credentials out of evidence. P9-01 is complete when all three source baselines are repeatable and the expected schedule behavior has an executable regression test.

## Rollout boundaries

Use a disposable mirror first. Keep both catalog schedules at their existing 15-minute intervals and preserve the exporter allowlist, reporting-file guard and read-only mounts. Before any downgrade, drain work and preserve an encrypted archive. Reconcile writes before restoring older data. Increasing row or byte ceilings, changing the exporter, adding source writes, cross-table atomic publication and automatic deletion of absent records remain separate decisions.
