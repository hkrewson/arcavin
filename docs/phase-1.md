# Phase 1 — a durable relational workspace

Planning date: 2026-12-16. This is the implementation plan. P1-01 through P1-06 now have local implementations; the remaining work packages are planned. See development.md and ADR 0001 for the foundation details. Stack accepted: TypeScript/React UI; Rust backend, workers, agent and formula core; JavaScript for user scripting.

## Outcome

Run one manager and one agent on separate Docker hosts, create and edit managed relational tables, bring a remote PostgreSQL table into the DW, and explore the data through a real grid and relationship graph. Formula references survive renames; record and variable changes recalculate correctly; restarting processes does not lose acknowledged managed writes or duplicate synced rows.

This is an internal alpha using disposable fixtures. Estimated effort: roughly 8–12 elapsed weeks for two experienced full-time engineers, including integration and verification, with overlapping work packages. This is a planning range, not a delivery commitment. Team familiarity with Rust, UI scope and unexpected source behavior can change it. It is a narrower milestone within the earlier 4–6 month useful-internal-version estimate.

## Demonstration scenario

1. Deploy the manager, worker, managed PostgreSQL and web UI on host A; enroll an agent on host B.
2. Connect the agent to a disposable PostgreSQL source with an Inventory table and stable UUID key.
3. Create Projects and Services in managed storage. Add text, UUID/link, decimal, checkbox and select fields through supported UI/API operations.
4. Create Projects → Services in the relationship graph using an explicit key pair, then add a second Services occurrence for a self-reference. Existing data is validated before a constraint is installed.
5. Create `ROUND({Monthly cost} * (1 + $table.{Reserve rate}), 2)` and show a server-computed preview.
6. Edit a cost, rename Monthly cost, and change Reserve rate. Results remain correct after reload and restart.
7. Sync Inventory inward through the agent using a consistent snapshot. Inspect its read-only source-owned fields, source identity and last observed timestamp.
8. Link selected managed Services to mirrored Inventory rows using platform link records. Explore those links from a basic detail panel, with source freshness visible.
9. Read data through MCP and perform a narrowly scoped managed-record update through the same application command path as UI/API.
10. Interrupt the agent or worker, reconnect and retry, then restore a backup into a clean test deployment and verify records, relationships, formulas and variables.

## Scope and explicit boundaries

| Area | Included in Phase 1 | Deferred, still required |
|---|---|---|
| Deployment | One manager, one worker, one remote agent, repeatable development/test Compose setup | HA manager, broad topology support, production rollout |
| Identity | Authenticated owner/editor/read-only identities, scoped service tokens, per-table read/write/schema permissions | Advanced SSO, fine-grained row/field policy UI, permission delegation |
| Managed tables | Table creation; supported field creation; CRUD; stable IDs; safe renames; optimistic concurrency | Arbitrary type conversion, destructive schema editing, attachments |
| Connector | PostgreSQL directly or via agent; schema/key discovery; paging; read-only source account | MySQL/SQLite implementations, external DDL and live remote writes |
| Sync | Manual and scheduled full snapshots into source-owned mirror fields; durable jobs; restart-safe apply | CDC, incremental timestamp polling, delete propagation and outbound sync |
| Formula language | Decimal arithmetic, ROUND, explicit null/error behavior, field references and typed literal scoped variables | An extensive formula function library, LET/derived variables, dates/volatile functions, SQL pushdown, browser WASM |
| Relationships | Same-database 1:N and self-reference through occurrences; platform link records to mirrored rows | General N:N authoring with rich junction fields, arbitrary predicates, composite-key authoring |
| Graph | Saved layout/occurrences, inspect/select edges, create/review supported links; keyboard alternative | Large-graph performance work, advanced diagram layout, dependency overlay |
| Interfaces | Editable grid, record detail/related panel, saved basic filters; contextual child creation | General interface designer, dashboards, additional views |
| API/MCP | Versioned HTTP contracts, OpenAPI, limited schema/list/query/update tools with scoped tokens | Full administration and sync/schema mutation coverage through MCP |
| Automation | Durable internal events/jobs and proposed typed JavaScript SDK contracts with examples | Arbitrary user-script execution, visual workflow builder, outbound webhook delivery and marketplace connectors |
| Recovery | Consistent backup/restore procedure for the implemented data/metadata set; automated restore verification | Operational RPO/RTO commitments, complete PITR service, attachment recovery |

Phase 1 external sources are read-only deliberately. A managed write routed through a remote agent, remote table creation and outbound synchronization remain later capabilities; none is implicitly claimed by a successful inbound sync. Full snapshots never treat an interrupted scan as a list of deletions. Missing records are marked absent from the last complete snapshot and retained; automatic deletion is deferred.

## Implementation structure

Proposed monorepo structure for Arcavin:

```text
apps/web/                 TypeScript/React UI
crates/domain/            Stable IDs, typed values, commands/events
crates/policy/            Shared authorization decisions
crates/metadata/          Implemented identity/catalog persistence and migrations
bins/admin/              Implemented migration/bootstrap executable
crates/catalog/           Tables, fields, occurrences, relationships, views
crates/managed/           Implemented typed catalog/record commands and retry receipts
crates/records/           Potential later extraction of record-specific services
crates/formula/           Parser, AST, type checks, dependencies, evaluation
crates/connectors/        Capability contract and PostgreSQL implementation
crates/sync/              Snapshot extraction, staging and reconciliation
crates/jobs/              Outbox, leases, retries and completion ledger
crates/api/               HTTP adapter
bins/mcp/                 Scoped stdio MCP adapter over HTTP
bins/server/             Manager composition and API entry point
bins/worker/             Recalculation/sync execution
bins/agent/              Enrollment, protocol and local connector routing
packages/api-client/     Generated TypeScript contracts/client
packages/script-sdk/     JavaScript SDK contract, typings and examples
ops/                     Development Compose, migrations and restore scripts
tests/fixtures/          Small managed and external example datasets
docs/                    ADRs, API/agent contracts and runbooks
```

Do not create empty crates merely to match this diagram. Establish enforceable module boundaries first and extract crates as code requires. No module writes another module's tables except through a documented transaction/command boundary. Server and worker share Rust domain services. The UI and MCP adapt the same commands rather than duplicate rules.

Provisional implementation default: one managed PostgreSQL instance with separate metadata/data schemas and roles, plus a separate external source fixture. This permits managed writes and the outbox to share one transaction. Formula previews run on the Rust server. Exact library versions and runtime packaging are pinned after a focused compatibility review; no framework choice is implied by this plan.

## Work packages and dependencies

| ID | Deliverable | Depends on | Acceptance evidence |
|---|---|---|---|
| P1-01 · IMPLEMENTED LOCALLY | Foundation: repo layout, Rust/TS builds, CI, Compose fixtures, versioned contracts, error model | Arcavin project setup; selected stack | Fresh checkout starts test environment; CI builds both languages; no real credentials in fixtures |
| P1-02 · IMPLEMENTED LOCALLY | Identity/policy, stable IDs, metadata migrations and transaction conventions | P1-01 | Unauthenticated/unauthorized calls denied; restart retains catalog; token secrets redacted |
| P1-03 · IMPLEMENTED LOCALLY | Managed table/field creation and CRUD, exact decimal values, row revisions, transactional audit/outbox | P1-02 | Duplicate retry does not duplicate writes; concurrent stale update rejected; failed write leaves no partial event |
| P1-04 · IMPLEMENTED LOCALLY | Rust formula parser/evaluator and dependency tracking; typed literal table/dataset/workspace-global variables | P1-02, P1-03 | Rename-safe references; cycle rejection; exact decimal fixtures; invalid formula leaves active definition intact |
| P1-05 · IMPLEMENTED LOCALLY | Worker leases, durable recalculation and UI result notifications | P1-03, P1-04 | Superseded calculation cannot replace newer results; restart resumes pending work; errors never become zero |
| P1-06 · IMPLEMENTED LOCALLY | Agent enrollment, authenticated encrypted channel, source capability routing and PostgreSQL connector | P1-01, P1-02 | Revoked/unknown agent rejected; source credentials remain scoped; bounded queries and disconnect recovery |
| P1-07 · IMPLEMENTED LOCALLY | Consistent source snapshots, staging/publish and sync ledger | P1-03, P1-06 | Interrupted snapshot retains previous published generation; retry preserves keys and local enrichment |
| P1-08 · IMPLEMENTED LOCALLY | Relationship entities, occurrences, native 1:N constraints, platform links and contextual creation | P1-02, P1-03; P1-07 for mirror links | Orphan/duplicate validation; reviewed constraint creation; same-table aliases do not copy data; no cross-source FK claims |
| P1-09 · IMPLEMENTED LOCALLY | React grid, field/formula editor, variable editor, graph, basic detail/related panel and freshness states | P1-03–P1-08; UI shell can start after P1-01 | Keyboard flows; reference insertion; rename/recalculation; graph authoring; permissions and stale states visibly correct |
| P1-10 · IMPLEMENTED LOCALLY | Limited MCP adapter and SDK examples against stable application contracts | P1-02, P1-03, P1-08 | Same denial and validation results as HTTP; token limits enforced; scripting examples clearly marked contract-only |
| P1-11 · LOCAL ACCEPTANCE PASSED | Crash/retry, migration, security-boundary and backup/restore verification | Throughout; full gate after P1-05–P1-10 | Reproducible test report and successful clean-target restore demonstration |

Dependencies are implementation order, not a request to spawn agents. Workstreams can overlap within a human/team development schedule: core/connector work and UI/contract work meet at explicit integration checkpoints.

## Suggested checkpoints

- Weeks 1–2: repeatable stack; authenticated managed CRUD; real grid connected to the API.
- Weeks 3–5: Rust formulas/variables and durable recalculation; PostgreSQL agent connection; basic relationship definitions.
- Weeks 6–8: reliable inward snapshot sync, graph authoring, related-record interface, limited MCP operations.
- Weeks 9–12: integration fixes, fault injection, recovery rehearsal, documentation and internal-alpha acceptance.

These are planning windows, not independent promises. Remove nonessential polish before weakening correctness or recovery gates.

## Definition of done

1. Demo scenario runs against real disposable databases on two hosts, with a documented single-machine fallback for CI.
2. UI/API/MCP enforce the same supported policy model; no write succeeds using read-only credentials.
3. Decimal results match fixtures. Field/variable rename preserves IDs. Deleted referenced fields are blocked in this phase. Null, empty, invalid and unavailable values are distinct.
4. Managed acknowledged writes survive process restarts; idempotent retries do not duplicate records. Worker claims are fenced and a stale calculation cannot overwrite a newer revision.
5. A full-source snapshot is consistent, staged and published atomically within the DW boundary. Disconnect, duplicate batch and crash tests leave the last complete generation intact.
6. Relationship creation validates keys and existing rows. Source-owned mirror values cannot be edited through the UI, API or MCP. Contextual child creation sets the intended parent identity.
7. Data-dependent calculations either have authorized inputs or are denied; advanced partial visibility is not faked by filtering only in the UI.
8. A backup restores metadata, managed records, links, variables, formulas and job state together. Restore resumes with synchronization paused until reconciliation; no accidental external actions replay.
9. All primary UI flows have keyboard support and reviewed error/loading/empty/permission states. Automated accessibility scans supplement rendered review.
10. The handoff describes supported limits, observed performance, restore procedure and known defects. Synthetic test success is not represented as a production security or durability certification.

## Decisions needed during the phase

Arcavin is the accepted name. The project folder is /Users/hamlin/Development/GitHub/hkrewson/arcavin. Public package namespaces and a domain are not yet registered by this project. Confirm provisional storage/scoping assumptions before freezing the domain schema. Set measurable update-latency and test-load targets before performance acceptance. Establish actual RPO/RTO, backup destination and retention before using valuable data. Select and threat-model the JavaScript isolation technology before the later user-script execution milestone.

No additional language decision is needed. P1-01 through P1-10 are implemented locally. Studio now provides persistent graph authoring, related-record navigation/contextual creation, source discovery and mirror controls. See [Studio workflows](studio-workflows.md) for capabilities and limits. P1-10 adds the [MCP tools](mcp.md) and [typed JavaScript examples](../packages/script-sdk/README.md). P1-11 passed [single-host acceptance](evidence/p1-11/acceptance.md). Physical two-host deployment, off-host recovery and operator-defined recovery objectives remain open. See [homelab readiness](homelab-readiness.md).
