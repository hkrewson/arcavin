# Arcavin — architecture

Status: architecture in development; application language stack accepted 2026-12-16. P1-01 foundation is implemented locally; domain features remain planned and there is no production deployment. Other proposals remain subject to the decision register.
Project name accepted by the user on 2026-12-16. Companion: [interactive mockup](../mockup/index.html), [design contract](design-contract.md), [decisions](decisions.md).

## Product contract

A single workspace with a simple, clean, modern interface for managed, connected, and synchronized relational data across Docker hosts. Users create tables, typed fields, relationships, contextual interfaces, formulas, variables, and automations without needing to understand physical storage. API and MCP use the same authorization and business rules as the UI.

Accepted requirements: manager plus remote agents; PostgreSQL/MySQL/SQLite source coverage; table creation in managed storage or authorized remote schemas; inward sync; eventual outward sync; rich field types; custom interfaces; live dependent calculations; rename-safe curly-bracket references; local/global variables; automation integrations and a scriptable path; modularity, security, and durable, accurate data.

No database is changed by this design exercise. Mockup records are fictional, in memory, and reset on reload. The mockup uses a deliberately small formula interpreter, not a production engine.

## Deployment and module boundaries

```mermaid
flowchart TD
  UI[Web application] --> API[API and MCP adapters]
  API --> Auth[Identity and policy]
  Auth --> Domain[Catalog, records, relationships and views]
  Domain --> Calc[Formula compiler and dependency planner]
  Domain --> Metadata[Metadata PostgreSQL]
  Domain --> DW[Managed data PostgreSQL]
  Domain --> Outbox[Transactional outbox]
  Outbox --> Workers[Calculation, sync and automation workers]
  Workers --> Domain
  Domain --> Router[Connector routing]
  Router --> Direct[Direct database connectors]
  Router <-->|mTLS, authenticated jobs| Agents[Remote host agents]
  Agents --> Sources[Local PostgreSQL / MySQL / SQLite]
  Workers --> Sandbox[Isolated script runners]
  Sandbox -->|Proposed patches| Workers
```

Start with a modular main service and separate worker/agent processes. Avoid splitting every domain into a network service. Each module owns its schema, contracts, migrations and tests; other modules call its public interfaces rather than writing its tables.

Modules: identity/policy; catalog/schema; records/relationships; formulas/variables; views/interfaces; connectors/agents; sync/provenance; automation/runtime; audit/recovery; API/MCP adapters. A shared contract package defines identifiers, typed values, errors and versioned commands/events. UI components consume these contracts, not database driver objects.

The main server is initially a single coordination point, not high availability. Agents provide multi-host access, not automatic manager failover. Horizontal workers use leases and fencing tokens. Agent protocol and module interfaces are versioned and support compatible rolling upgrades.

Metadata and managed user data are logically separate. First deployment may use one PostgreSQL instance with separate schemas and roles, allowing local transactional integrity; separate containers later require explicit cross-store recovery coordination. Attachments live in object/file storage with checksums and metadata references.

## Table and connector contract

| Mode | Ownership | Supported behavior |
|---|---|---|
| Managed | Platform owns physical schema and data | Full field system, links, schema changes and calculation materialization |
| Connected | External owner; capability-specific access | Live query/CRUD, optional DDL, virtual enrichment, observed freshness |
| Synced | Source-owned mirror plus separate local enrichment | Inward replication; preserved provenance; explicit publish mappings later |

Data edit, schema edit, table create and publish are separate capabilities. Support is recorded per connector/table, not inferred from a successful connection. Tables lacking stable unique keys are read-only until a reliable identity strategy is approved. Composite keys are supported as structured values, not ambiguous string concatenations.

Agents connect outbound; each source is routed directly or through a designated agent. Database credentials are scoped to sources. Network reachability and Docker network membership are configured explicitly. Docker socket access is optional discovery functionality, not required for query execution. A remote is not automatically trusted with every source.

SQLite is accessed locally by its agent, respecting WAL/locking and application ownership. Never mount a live SQLite database over a network filesystem as the default integration. Consistent extraction uses a supported backup/snapshot mechanism. Some application databases should be written through their application's API instead of SQL because SQL bypasses application invariants.

Native same-source relationships use foreign keys/junction tables where possible. Cross-source relationships use source/table/record IDs in platform link tables. No promise of atomic cross-host transactions. Large cross-source joins and rollups run on synchronized DW data; small live lookups have explicit limits, cancellation and freshness metadata.

## Formula engine independent of storage

Formulas are a typed, side-effect-free expression language. The compiler resolves references to stable identifiers, produces an AST and dependency graph, and selects a portable execution plan. PostgreSQL execution is an optional optimization, not the definition of formula behavior. Only push down operations whose decimal, null, date, timezone, comparison and error semantics match conformance fixtures; otherwise evaluate in the portable engine.

Examples of proposed syntax:

```text
ROUND({Monthly cost} * (1 + $table.{Reserve rate}), 2)
{Monthly cost} * $dataset.{Exchange rate}
IF({Status} = "Active", {Monthly cost}, 0)
LET(rate, $global.{Default rate}, ROUND({Usage} * rate, 2))
```

The last two examples belong to the proposed language; the mockup only implements arithmetic and ROUND with field/table/global references. Production needs exact decimal arithmetic, not binary float arithmetic for monetary values.

Formula definition: stable ID; owning field ID; expression AST; rendered expression; expression-language version; result type; dependency IDs; permissions; revision. Stored references are e.g. `FieldRef(field_id)` and `VariableRef(variable_id)`, never a name-based string replacement. Rename changes the rendered label and autocompletion without changing identity. Delete requires dependency impact review; broken references remain explicit errors, never silently rebind to a new field with the old name. Copy/import remaps IDs with a reviewed mapping. Names containing braces need grammar-defined escaping or token-editor insertion; reject ambiguous names until that exists.

Editor: searchable field/variable/function picker, cursor insertion, type hints, keyboard completion, inline validation, sample-record preview, dependent-field impact and save/cancel. Draft errors do not replace the active definition. Stored configuration and table data have distinct revisions.

### Recalculation and freshness

1. Validate an authorized record change and expected version.
2. Commit source values, revision and outbox event atomically for managed data.
3. Find affected dependencies, invalidate caches, and schedule ordered work.
4. Evaluate against pinned input, schema, formula and variable revisions.
5. Publish results only if these revisions are still applicable; otherwise supersede and requeue.
6. Notify subscribed clients; show pending/current/stale/error states and last successful value separately.

Small row-local calculations may be evaluated within the write transaction. Relationship aggregates and broad variable changes run asynchronously. Dependency edges cover record fields, links, aggregate membership, variables and formula definitions. Reject cycles, including variable/formula cycles. Coalesce repeated updates; bound fan-out; retry idempotently. Volatile functions such as NOW require explicit timer dependencies, timezone policy and refresh cadence. They are not implicitly recalculated every millisecond.

Platform-originated edits can appear immediately as optimistic previews, followed by server-confirmed results. External writes require CDC, triggers/change logs or polling. Freshness must state the connector's observation window. A polling connector cannot promise instantaneous updates. Lookup errors and unavailable sources are not zero values.

For connected tables, virtual formula values live in the platform cache/metadata layer unless the user explicitly maps a computed output to a writable source column. Direct writes outside the platform are not observable until a connector reports them. Audit records preserve input versions needed to explain results.

## Variables

Three concepts are intentionally distinct:

- Expression-local bindings (`LET`): immutable values within one evaluation, no shared state.
- Configuration variables: typed, versioned values scoped to table, dataset, or global namespace.
- Automation state: durable workflow checkpoints/state, not mutable variables shared with formulas.

Global means workspace-global by default; instance-wide variables are a separate privileged feature. Explicit `$table`, `$dataset`, `$global` references prevent accidental shadowing. A variable resolves to a stable ID, carries type and ownership, and emits a change event on mutation. Change preview reports dependent fields and estimated affected records. Record computation pins a consistent variable revision. Broad changes can publish an entire completed calculation generation rather than expose a mix of old/new aggregate results.

Start with literal configuration values. Derived variables and formulas that aggregate a dataset can follow after graph/cycle behavior is proven. Do not expose credentials as formula variables: secrets are separate opaque handles usable only by authorized automation/integration actions. Decide whether cached computed fields may reveal restricted inputs; default is to deny derived access unless dependency visibility or an explicit declassification policy permits it.

## Automations and scripting

Triggers: committed record changes, entering/leaving a saved condition, schedules, signed inbound webhooks and manual runs. Actions: create/update/link records, send an approved outbound webhook, invoke a connector or run a script. Define whether triggers observe source edits or settled computed results; use settled results for formula-dependent conditions to avoid half-updated state.

Use a durable execution ledger with trigger event ID, actor, policy version, inputs, attempt count, output and causal chain. At-least-once delivery plus idempotency keys and deduplication; do not promise exactly-once external effects. Bound retries, duration, concurrency and causal depth. Prevent self-triggering loops. Failed jobs go to a visible review/retry queue. Timeouts after external writes may mean outcome unknown; reconcile before retrying blindly.

Provide signed, versioned webhooks and a documented API first so external workflow automation services can integrate. This does not imply native marketplace connectors already exist. Allowlisted destinations, secret rotation and replay protection belong to integrations.

P3-10 adds the [isolated JavaScript runner](scripts.md). A separate Rust worker sends a bounded projection of matched records through a private Unix socket. A networkless container runs QuickJS compiled to WebAssembly in a fresh process. The worker validates every proposed update, rechecks authority and writes revisions, events and the run result atomically. Scripts never receive database credentials or API tokens.

The [typed JavaScript SDK](../packages/script-sdk/README.md) distinguishes the synchronous automation context from the broader proposed SDK. Scripts cannot mutate formula values directly. Formula custom functions remain a separate design question.

## Security architecture

Rust reduces important memory-safety risks but does not implement authorization, stop SQL injection by itself, or prevent data corruption from incorrect logic. Security is a system property across UI, API, MCP, agents and runners.

- Shared policy enforcement for row/field/table/source permissions on every server-side operation; UI visibility is not authorization.
- Service identities for automation/MCP, narrowly scoped tokens, expiry, revocation and actor attribution.
- Agent enrollment with short-lived bootstrap tokens, mTLS identity, rotation/revocation, source-specific capabilities and fencing against stale jobs.
- Parameterized values, validated/quoted identifiers, operation allowlists, result/timeout limits and SSRF protection for configured endpoints.
- Encryption in transit; credentials encrypted with keys outside database dumps; restricted logs and sensitive-field redaction.
- Scripts and plugins isolated from the manager and database credentials; egress, CPU, memory and runtime quotas.
- Authenticated updates, pinned dependencies, signed release artifacts where practical, dependency review and independent security tests before exposing the service.
- Audit successful/denied writes and schema changes with actor, origin, revisions and correlation IDs. Restrict audit access and retention; administrative tamper resistance requires an independent audit destination.

Threat model must cover a compromised agent, malicious source schema, hostile script, stolen MCP token, injection in user data and unauthorized inference through rollups. A source or table label is untrusted content, including when surfaced to an AI client.

## Data integrity and recovery

Source records are authoritative; computed values are reproducible derived data. Synced source-owned fields are separate from editable enrichment so resync cannot erase user work. Every mirrored row retains source identity, source version/checkpoint and observation time. Outbound publish mappings define field ownership and delete policy explicitly.

Managed writes use transactions, foreign keys, uniqueness/check constraints, optimistic concurrency and idempotency keys. Schema changes have a preview, dependency impact, compatibility checks and staged migrations. Conversions that lose information require explicit review. Avoid dropping original values until recovery retention expires.

Sync: take a consistent snapshot, capture a matching change checkpoint where supported, apply ordered/idempotent batches, and commit checkpoint advances with applied changes. Use staging tables for full refreshes and publish only completed generations. Deletes require tombstones/change logs or complete snapshot reconciliation. Failed or partial scans must never be interpreted as deleted source rows. Unknown schema drift quarantines incompatible rows and pauses affected mappings.

Publish: draft mapping → compare source/target → preview change set → authorized apply → reconcile. Use last-seen target versions to detect conflicts. An application API may be required for safe destinations. Cross-host actions use explicit partial outcomes and compensations rather than claiming distributed ACID.

Backup metadata, managed data, attachments, job ledger and encryption-key recovery material as a coordinated recovery set. PostgreSQL point-in-time recovery is a proposed option; exact RPO/RTO and retention remain decisions. Regular restore drills must prove links, formula definitions, source mappings and attachments survive together. Pausing sync/automation during restore prevents replay into external systems; resume from reconciled checkpoints and a new execution epoch.

Release gates: formula semantic fixtures; property tests for identity/round trips; connector conformance; rename/delete/schema migration tests; concurrent edit and recalculation races; duplicate/out-of-order delivery; disconnect/crash/restart; permission/inference boundaries; restore drill; sync reconciliation. Real-time freshness SLOs, load limits and backup objectives are set from expected workloads, not guessed guarantees.

## Accepted application stack — 2026-12-16

The user accepted TypeScript/React for the UI, Rust for the backend and host agents, and JavaScript for scripting. Rust also implements the background workers and portable formula core. The UI uses generated, versioned API types; backend authorization, writes, relationship semantics, sync and calculation rules have one authoritative Rust implementation. User scripts run through a separate JavaScript execution boundary and scoped SDK.

This settles the language choice; implementation spikes validate connector behavior, formula semantics and recovery rather than reopen the stack decision. PostgreSQL remains the proposed managed storage engine. Foundation tooling is now Vite/React, Axum/Tokio, SQLx and Utoipa with generated TypeScript contracts; see [ADR 0001](adr/0001-foundation-tooling.md). The script isolation runtime remains a later selection. A server formula-preview endpoint comes first; compiling the Rust formula core to WebAssembly is optional later. Do not maintain a second production JavaScript formula interpreter. The existing browser mockup is explicitly disposable demonstration logic.

## Visual relationship graph

The graph is a required modeling and exploration surface: table occurrences, relationship entities, native constraints, cross-source logical links, and later query relationships. The same table may appear more than once without duplicating data. Graph authoring integrates with schema migrations, field permissions, formula paths and contextual record creation. See [Relationship graph](relationship-graph.md) for full semantics and mockup scope; [Language choices](language-choices.md) expands the stack recommendation.

## Delivery sequence

1. Execute [Phase 1](phase-1.md): a durable end-to-end slice with the accepted stack, managed tables, a remote PostgreSQL source through an agent, one-way snapshot sync, stable-ID formulas, variables, basic graph authoring, permissions, API and a limited MCP surface.
2. Expand connectors to MySQL/SQLite, support incremental sync and broader remote writes, and extend recovery coverage.
3. Expand formula functions and relationship/interface building; implement webhook automation and the isolated JavaScript runner against the SDK established in Phase 1.
4. Add controlled outward publish, followed by selective bidirectional synchronization if needed.

The first phase uses disposable data and a controlled internal deployment. It does not retire any of the original requirements; deferred features are explicitly sequenced in the phase plan. No repository, production service or live source connection is created by this planning update.

Prototype scope and production security are intentionally different: this mockup demonstrates interaction decisions and is not deployable database middleware.

## References

- [Django](https://www.djangoproject.com/) — Python framework.
- [TypeScript handbook](https://www.typescriptlang.org/docs/handbook/) — frontend/shared contract language.
- [Rust safety guarantees](https://doc.rust-lang.org/rustc/exploit-mitigations.html) — memory/thread safety scope.
- [SQLite over a network](https://sqlite.org/useovernet.html) — local-agent access rationale.

## P1-04 implementation status

The portable Rust formula core, stable-ID ASTs and dependency edges, literal scoped variables, dataset grouping, server preview and Studio editor are implemented locally. Formulas are virtual values evaluated on server reads/writes; background recalculation and cross-client notifications remain P1-05. [Implemented semantics](formulas.md) and [ADR 0004](adr/0004-portable-formulas.md) distinguish the current slice from the broader design above.

## P1-05 implementation status

A separate Rust worker now claims durable table-generation jobs, calculates pages, and publishes only under a current lease/generation. API reads use completed results or calculate current values directly. Studio uses authenticated polling to refresh grids while preserving editor drafts. [Background processing](background-processing.md) and [ADR 0005](adr/0005-durable-calculation-generations.md) document the correctness contract and current full-table recalculation limits.

## P1-06 implementation status

Outbound Rust agents now enroll with certificate-bound bootstrap tokens and communicate through a separate mTLS listener. Source credentials and table allowlists remain agent-local; the server routes bounded PostgreSQL discovery and UUID-page reads. Rotation, revocation and leased-result fencing are implemented. Studio provides agent and connection administration. The inward sync worker uses consistent snapshots. Remote writes remain deferred. See [agents](agents.md) and [ADR 0006](adr/0006-agent-identity-and-source-routing.md).

## P1-07 implementation status

The managed module now owns inward snapshot definitions, durable run state, private staging and atomic mirror publication. Agents extract a complete, bounded PostgreSQL repeatable-read snapshot using protocol envelope version 2. Source UUIDs and field mappings stay stable; source fields are read only, local enrichment survives refreshes, and missing rows remain with explicit absence provenance. Manual and scheduled runs recheck authorization and source/agent/definition versions before publication. The existing worker also advances sync phases and recalculates affected formulas. See [inward synchronization](inward-sync.md) and [ADR 0007](adr/0007-inward-snapshots.md) for transaction boundaries, evidence and the 1,000-row/512-KiB alpha limit.

## P1-08 implementation status

The managed relationship module owns occurrences, checked native constraints, platform associations and contextual creation. Native references use local managed UUID child fields and intrinsic parent record IDs; platform links preserve source ownership and retain absent-mirror associations. Both endpoint permissions apply to reads and mutations. See [relationships](relationships.md), [ADR 0008](adr/0008-relationship-enforcement.md), and the [homelab alpha path](homelab-readiness.md).

## P1-09 Studio integration

Studio now composes the existing server contracts into live graph authoring, a related-record panel and source/mirror workflows. Relationship components live under `apps/web/src/relationships`; API decoding and command helpers remain in `packages/api-client`. No relationship rules move into the browser: native constraints, permissions, expected versions and idempotent receipts remain server responsibilities.

Graph polling runs every five seconds; related-record polling runs every three seconds. Responses from obsolete selections are discarded. Drafts keep their original base versions and are not replaced by background reads. Network errors mark retained graph data stale, while authorization failures clear inaccessible data. Source discovery uses durable agent jobs; source credentials remain local to the agent. See [Studio workflows](studio-workflows.md).

## P1-10 implementation status

The [Rust MCP process](mcp.md) runs beside the client over stdio. It resolves the workspace from the configured bearer token and forwards a fixed set of reads and a single-record patch through the versioned HTTP API. The server owns policy, validation, revision checks, receipts, audit and recalculation. No extra database connection or public listener is required. The proposed scripting context remains independent of MCP.
