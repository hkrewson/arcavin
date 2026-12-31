# ADR 0007: Bounded complete snapshots and atomic mirror publication

Status: accepted for P1-07, 2026-12-17.

Use one bounded PostgreSQL repeatable-read transaction per source-table snapshot, transported by agent protocol version 2. Stage the complete result privately and publish through the managed module in a single database transaction. Keep source UUIDs stable, source fields read only, local enrichment untouched, and missing records retained with explicit absence provenance.

The initial ceiling is 1,000 records and 512 KiB. This avoids holding/exporting source transactions across HTTP pages or claiming consistency from unrelated reads. Larger datasets need a future streaming/session protocol with explicit snapshot lifetime and failure handling; increasing a UI page size is not that solution.

Keep the sync module inside `crates/managed` because it owns physical managed storage and its publication transaction. `arcavin_agents::enqueue` accepts an existing transaction to atomically create a durable source job with the sync ledger. The sync worker reads the bounded completed-job envelope, validates it again, and does not write agent job state. PostgreSQL row locks and run-state checks serialize bounded phases; no network call occurs under the publication transaction.

Revalidate authorization, agent/source versions and mirror definition on publication. Schedules execute under their configuring API token or, from migration 24, a mirror-specific grant delegated by a Studio owner. Schema drift fails closed. Detailed behavior, limits and verification are in [inward synchronization](../inward-sync.md).
