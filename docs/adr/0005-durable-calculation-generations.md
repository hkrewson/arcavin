# ADR 0005 — Durable calculation generations and authenticated live checks

Status: implemented locally, 2026-12-17.

Recalculation must survive worker loss without publishing results from superseded inputs. Open clients need updates without losing drafts or retaining revoked access.

Use one coalescing generation job per managed table, enqueued in the source transaction. Process bounded pages under expiring, randomly tokened leases. Publish only after validating the generation and lease under the job-row lock. Persist the cursor with the calculated page and expose cached results only after the entire generation completes. On cache misses, retain authoritative read-time calculation. This gives simple correctness across crashes, partial scans and concurrent edits, at the cost of full-table work and temporary read-time calculation load.

Use authenticated two-second polling of a durable table status for the first live client implementation. It works with the existing bearer transport and proxies and rechecks authorization on every request. Compare generations to recover missed changes; refresh the grid, preserve open drafts, and show explicit disconnected/pending states. This deliberately does not promise instant push transport or update open editor inputs underneath the user.

Keep worker orchestration separate from the pure formula engine. Scope-wide variable invalidation is conservative. Dependency-targeted jobs, push transport and operational tuning can replace these strategies while retaining generation fencing and server-side authorization.

See [background processing](../background-processing.md) for exact semantics, limits and verification.
