# Phase 11 · Read paired mirrors from one source snapshot

**[P11-01](phase-11-baseline.md), [P11-02](pair-snapshot-protocol.md) and [P11-03](pair-snapshot-authorization.md) passed locally. P11-04 is next.** The [alpha80 deployment](phase-10-acceptance.md#homelab-deployment) gives the catalog one 15-minute schedule and one warehouse publication. Each mirror still reads the source separately. If the reporting file changes between reads, a single publication can contain data from two different versions.

[Roadmap](roadmap.md) · [Backlog for Phases 12–18](backlog.md)

## Goal

Let an owner require a common source snapshot for a [mirror pair](mirror-pairs.md). Both reads must see one committed source state. If the agent cannot establish that guarantee, keep the previous publication available and explain what blocked the refresh. Show readers which guarantee applies to the data they are viewing, even after settings change.

## First regression fixture

Reuse the [series and volumes fixture](phase-10-baseline.md) on disposable PostgreSQL, MySQL and SQLite sources. Start with North and one 100-page volume. Stop after the first source read, before the second begins. In a separate transaction rename North to South and add a 40-page volume. Resume the read. Repeat in reverse read order and with an atomic replacement of the SQLite reporting file.

| Read order | Possible separate reads | Required shared snapshot established before the edit | Next fresh snapshot |
| --- | --- | --- | --- |
| Series first | North · 2 volumes · 140 pages | North · 1 volume · 100 pages | South · 2 volumes · 140 pages |
| Volumes first | South · 1 volume · 100 pages | North · 1 volume · 100 pages | South · 2 volumes · 140 pages |

Record the actual dispatch order and both capture boundaries. Use a connector test harness for orders the worker cannot produce. Bound writer waits and record any blocked commits separately. Verify both filters, group counts, page totals and exported CSV. A failed attempt must preserve both prior run IDs and checkpoints. Keep live records and credentials out of evidence.

## Scope and compatibility

- Keep existing pairs on separate reads until an owner opts in. Require one reviewed relationship, one workspace, one source and one agent. Preserve the saved methods, cadence, local edits and independent mirror behavior.
- Keep the [standard limits](phase-10-acceptance.md#operating-limits) of 1,000 rows and 524,288 encoded bytes per member. Bound the combined response and source transaction lifetime. Close the source transaction before waiting for warehouse publication.
- Require explicit operator enablement and a compatible agent. Loss of support blocks a required snapshot. Only an explicit owner change can return that pair to separate reads.
- Defer large pairs, groups of three or more, cross-source coordination and writes to sources. A snapshot of a reporting file describes that file at capture time. Its upstream refresh can still lag.

## Delivery order

| Item | Work | Acceptance |
| --- | --- | --- |
| [P11-01](phase-11-baseline.md) | Baseline complete | Run the fixture above against Phase 10. Save repeatable barriers, observed results, capture times, run IDs and CSV comparisons for all three connectors. |
| [P11-02](pair-snapshot-protocol.md) | Pair settings and protocol complete | Version the pair setting and negotiate a separate capability alongside [agent protocol 2](agents.md). Test old agents, stale offers, incompatible gateways and upgrades with the feature off. Existing schedules and historical publication labels stay unchanged. |
| [P11-03](pair-snapshot-authorization.md) | Authorization complete | Bind both projections, the reviewed relationship, source revision and agent identity to one attempt. Check both grants at dispatch and publication. Deny a revoked member, changed allowlist or stale lease without exposing restricted data. |
| P11-04 | SQLite | Run both full reads on one read-only connection and snapshot. Exercise file replacement, concurrent edits, locks, schema changes and per-member limits. Prove the next attempt opens the current file. |
| P11-05 | PostgreSQL and MySQL | Use a single read-only transaction per attempt. Prove consistent reads under concurrent commits on both engines. Reject unsupported isolation or storage engines. Test timeout and transaction cleanup. |
| P11-06 | Publication and checkpoints | Carry both results through one validated attempt and the existing atomic commit. Cover full, incremental and mixed methods, moved references, absent and returning rows, local conflicts and failure after the first warehouse write. |
| P11-07 | Scheduling and recovery | Race two workers and manual dispatch. Interrupt between reads, after staging and after commit. Retry both reads on a fresh snapshot. Reject late results, release locks and preserve cadence without duplicate events or missed-slot replay. |
| P11-08 | Studio | Preview eligibility and saved cadence, opt in, inspect the last successful capture, diagnose a blocked agent and retry. Cover stale settings, pause, unpair and an explicit return to separate reads. |
| P11-09 | Reports and exports | Bind capture mode to the publication. Check related filters, charts, totals, formula freshness and CSV during a concurrent refresh and after field access changes. Never infer consistency from equal timestamps. |
| P11-10 | Resources and accessibility | Compare source writer waits, transaction duration, memory, staging cleanup and unrelated sync latency with [Phase 10](pair-resources.md). Test keyboard, narrow screens, touch, spoken statuses and focus after cancellation and retry on a physical phone. |
| P11-11 | Release acceptance | Rehearse upgrade from the current pre-Phase 11 release and check alpha80 compatibility, encrypted restore with dispatch paused and rollback on isolated sites. Run three real intervals with an intervening source change and a failed attempt. Reconcile both reports, document limits and decide deployment and live opt-in separately. |
