# Decision register

The user accepted TypeScript/React for the UI, Rust for the backend and agents, and JavaScript for scripting on 2026-12-16. D01 and D02 are settled. Other entries remain proposals or required features as marked. The static UI mockup remains an interaction prototype. A separate React/Rust foundation now exists; see [ADR 0001](adr/0001-foundation-tooling.md).

| ID | Decision | Proposed default | Why it matters |
|---|---|---|---|
| D01 · ACCEPTED | Application implementation stack | TypeScript/React UI; Rust backend, workers, agent and formula core | User selected the proposed architecture; spikes validate implementation details, not language selection |
| D02 · ACCEPTED | Script language | JavaScript with typed SDK documentation | User approved; independent of backend; one supported user language initially |
| D03 | Meaning of global variables | Workspace-global; explicit table/dataset/global scopes | Prevent cross-workspace leakage and surprising shadowing |
| D04 | Required live-update latency | Immediate preview for own edits; confirmed asynchronous calculations; connector-specific external freshness | Polling cannot observe remote edits immediately |
| D05 | Formula values on remote tables | Virtual by default; explicit materialization mapping | Avoid silently modifying third-party application schemas |
| D06 | Derived-field permissions | Require dependency visibility unless explicitly authorized otherwise | Rollups can leak protected data |
| D07 | Automation writes | Authorized service identity, scoped capabilities, dry-run support | Scripts need a safe execution and accountability model |
| D08 | DW and metadata deployment | One PostgreSQL instance initially, separate schemas/roles | Simplifies atomic changes; physical separation changes recovery complexity |
| D09 | Recovery objectives | Choose RPO, RTO, retention and backup destination before real data | Determines storage and operating cost |
| D10 | Outbound sync authority | Per-field ownership and explicit publish mappings | Avoid competing writers and silent conflict resolution |
| D11 · REQUIRED | Visual relationship graph | Table occurrences, inspectable edges, visual relationship creation | User requested; modeling semantics still require review |
| D13 · ACCEPTED | Project name | Arcavin | Arcavin Inward in electric blue selected on 2026-12-31 |
| D12 | Relationship storage and write semantics | Classify native constraints, platform links, and query relationships explicitly | A visual line must not imply an unenforceable foreign key or ambiguous write path |

No direct conflict with the requested features was found. There are constraints requiring agreement: globally instantaneous external updates cannot be guaranteed; an unrestricted script inside a formula conflicts with deterministic recalculation; automatically writable formulas on arbitrary remote schemas conflict with source ownership; Rust alone cannot satisfy the security requirement.

D01 and D02 are accepted and do not require further language comparison. D03–D06 and D12 remain provisional modeling defaults. PostgreSQL managed storage, exact library versions, deployment packaging and recovery objectives are distinct decisions. See [Language choices](language-choices.md), [Phase 1](phase-1.md) and [Relationship graph](relationship-graph.md). Arcavin is the accepted project name (2026-12-31); see [Naming](naming.md).

P1-01 implementation selections: Vite/React frontend, Axum/Tokio Rust service, SQLx PostgreSQL access, Rust-derived OpenAPI and generated TypeScript contracts. See [development instructions](development.md). These selections do not complete identity/policy or approve public exposure.

P1-02/P1-03 implementation defaults are recorded in [ADR 0002](adr/0002-identity-and-metadata.md) and [ADR 0003](adr/0003-managed-storage-and-commands.md): scoped opaque credentials, shared Rust policy, typed managed PostgreSQL columns, string-encoded exact decimals, immutable IDs, revision checks and durable command receipts. These are local alpha implementations; production exposure and recovery objectives remain separate decisions.
