# ADR 0003 — Typed managed storage and idempotent commands

Status: accepted implementation default for P1-03, 2026-12-17.

Use a physical PostgreSQL table per managed table and typed physical columns per field. Keep stable UUIDs separate from names. A JSONB document store would simplify initial CRUD but postpone native field constraints, relationship keys and SQL analysis; those are central to the accepted architecture.

Keep general DDL privileges out of the application role. Two restricted, migration-owned SECURITY DEFINER functions provision registered UUID-derived tables/columns using fixed type mappings and a fixed search path. Application authorization remains in the Rust command module, as in P1-02. Direct database/runtime credentials remain trusted infrastructure, not end-user credentials.

Represent decimal API values as strings and validate lexical precision without floating point. Store them as exact unconstrained PostgreSQL numeric values with explicit bounds; never silently round. This phase permits 20 integer and 18 fractional digits. Formula arithmetic must build on this exact-value contract in P1-04.

Require caller-supplied UUID command IDs for every managed mutation, with durable receipts scoped to workspace and principal. Serialize retries with advisory transaction locks and check payload fingerprints. Always reauthorize before receipt replay. Commit physical changes, catalog metadata, receipts, audit and outbox atomically. Use table revisions for schema changes and record revisions for row updates/deletes.

Keep these rules in one managed Rust module with internal catalog/records/validation/transaction modules rather than duplicating them in HTTP or UI. Expose a compact grid and contextual form now; preserve the richer grid and graph work for P1-09/P1-08.

Consequences: native relational work is enabled, but provisioning functions become part of the privileged interface and require review with every extension. Decimal display scale, client retry persistence, receipt retention/erasure and bulk throughput remain explicit follow-on work. Table/field deletion and type conversion remain deferred to avoid introducing destructive schema transitions prematurely.

Implementation references: [SQLx dynamic queries](https://docs.rs/sqlx/latest/sqlx/fn.query.html) and [PostgreSQL function security](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY).
