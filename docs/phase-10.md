# Phase 10 · Publish related mirrors together

**[P10-01](phase-10-baseline.md) passed locally on all three connectors. [P10-02](mirror-pairs.md) passed locally with pairing off by default. [P10-03](mirror-pairs.md#p10-03--pair-authorization) passed the isolated authorization checks. [P10-04](mirror-pairs.md#p10-04--manual-full-refresh) passed locally on all three connectors. [P10-05](mirror-pairs.md#p10-05--incremental-refresh) passed locally on all three connectors. [P10-06](mirror-pairs.md#p10-06--shared-schedule) passed the local scheduling checks. [P10-07](mirror-pairs.md#p10-07--cancellation-and-recovery) passed the local recovery checks. [P10-08](mirror-pairs.md#p10-08--studio-controls) passed the local Studio checks. [P10-09](mirror-pairs.md#p10-09--reports-and-exports) passed locally on all three connectors. [P10-10](pair-resources.md) passed the local resource and browser checks. The [iPhone and VoiceOver checks](pair-resources.md#physical-phone-checklist) uncovered two focus issues. Both fixes were retested on the phone. [P10-11](phase-10-acceptance.md) passed isolated upgrade, rollback, recovery and report checks.** [Alpha80 is live](phase-10-acceptance.md#homelab-deployment) with one shared 15-minute catalog schedule. [Phase 11](phase-11.md) addresses consistency between source reads.

## Why this comes next

The first two catalog refreshes after deployment finished about ten seconds apart. Before pairing, each table [published independently](inward-sync.md#related-mirror-publication). A report can count new volumes under an older series name. If the series refresh fails, that combination can persist for several intervals. [Freshness labels](related-report-freshness.md) help readers spot it.

An owner should be able to pair two mirrors so that the last complete report stays available until both replacements are ready. If either refresh fails, the owner can see which table needs attention and retry the pair. Readers see one publication time and both source capture times. The source may change between reads. A shared warehouse commit gives no guarantee of a single source snapshot.

## Proposed first release

- Support two existing standard mirrors joined by a reviewed relationship, in one workspace, using one source and agent. Start with manual full refreshes, then add incremental runs and one shared interval. Keep grouping optional and off by default.
- Pair idle mirrors only. Show both saved schedules and require an explicit choice of manual or shared cadence. Suspend individual dispatch while paired. Prevent individual runs and conflicting edits through every client. Unpair into paused schedules and show the owner what can be resumed.
- Keep each mirror’s method, record identity, local edits, absence rules and authorization checks. Advance both checkpoints, records, history and publication metadata in one transaction. Queue recalculation only after commit and expose pending results until consistent.
- Keep large transfers on independent mirrors. Defer larger groups, cross-source coordination, common source transactions, source writes, automatic deletion and higher limits. Preserve the existing exporter and read-only mounts.

## Milestones

| ID | Deliverable | Acceptance check |
| --- | --- | --- |
| P10-01 | Reproduce mixed reports | Hold the parent refresh while the child publishes in a disposable workspace. Record both publication IDs, related totals, filter results and CSV before, during and after recovery. Repeat on PostgreSQL, MySQL and SQLite. |
| P10-02 | Membership and API | Add a versioned pair, migration, generated client and operator switch. Upgrade alpha79 with zero pairs. Reject stale edits, overlapping membership, incompatible sources, large schedules and bypasses from older clients. |
| P10-03 | Authorization | Require owner access to both tables and the relationship. Verify both grants, source scope, agent and definition versions at dispatch and commit. Revocation during staging aborts both. Restricted readers learn no hidden names or counts. |
| P10-04 | Manual full refresh | Reserve both members in stable order. Bound staging by the existing limits for each table. Run concurrent readers across the commit and inject failure after the first write. Prove that neither a partial result nor a duplicate publication is visible. |
| P10-05 | Incremental refresh | Cover a changed foreign key, missing and returning records, unchanged rows, mixed full and incremental methods and a local edit conflict. On failure both checkpoints and all local annotations survive. |
| P10-06 | Shared schedule | One due time and one active pair across two workers. Test simultaneous manual requests, missed slots, restart, pause and unpair. Preserve cadence without replay and keep independent schedules running. |
| P10-07 | Recovery | Exercise cancellation, timeout, disconnect, crash before and after commit and late replies. Release reservations, remove staging and retry from the last committed pair. Check for duplicate history and events. |
| P10-08 | Studio controls | Preview affected schedules, pair, refresh, inspect each member, pause, repair and unpair. Verify keyboard focus, narrow screens, accessible status announcements and stale browser sessions. |
| P10-09 | Reports and exports | Read both members from one committed version per report or export. Verify related filters, summaries, charts, CSV and formula freshness against P10-01, including a commit during a read and a revoked field grant. |
| P10-10 | Resource and accessibility checks | Compare independent and paired runs under contention with a large unrelated schedule. Measure wait, lock time, memory, staging, cleanup and standard latency against [Phase 9](schedule-resources.md). Verify touch, spoken VoiceOver results and cursor placement on a phone, including the outstanding Phase 9 flow. |
| P10-11 | Release acceptance | Rehearse alpha79 upgrade, encrypted restore with dispatch paused and rollback on isolated sites. Run three real intervals, induce one failure, recover and reconcile both reports against source. Document limits and make a separate rollout decision. |

## First regression fixture

Use one series named North with one 100-page volume. Rename it South and add a 40-page volume in a single source transaction. Delay the parent publication and let the child finish. Capture the current intermediate result of North with two volumes and 140 pages, then release the parent. Repeat with a parent failure. Retain the independent case as a compatibility test.

For a paired refresh, the only acceptable reports are North with one volume and 100 pages or South with two volumes and 140 pages. While blocked or failed, filtering on South returns no rows. After retry, filtering on North returns no rows. Check the same values in downloaded CSV and verify that no uncommitted labels appear. Keep credentials and live records out of fixtures and evidence.
