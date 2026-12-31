# Application language choices

Accepted 2026-12-16 by the user: TypeScript/React UI, Rust backend and agents, JavaScript scripting. This document records the decision and its rationale; alternatives below are historical comparisons, not open language choices.

## Accepted direction

TypeScript/React for the web interface; Rust for the server, connector/agent process and formula core; JavaScript for user automation in isolated workers; PostgreSQL for managed data and metadata. SQL is an internal connector/query representation, not the user-facing formula language.

This is two primary implementation languages (TypeScript and Rust), with JavaScript as the supported user scripting environment. It does not require Python and Go as additional runtime dependencies. Next.js is optional frontend delivery infrastructure, not a second authoritative backend. Keep authorization, writes, relationships, sync and calculation semantics in one Rust domain layer.

The decision favors a long-lived data platform with durable agents and a portable formula engine. It is not a claim that Rust applications are automatically secure or that TypeScript applications cannot protect data. Rust also owns the background workers and formula core so domain behavior is shared rather than reimplemented. P1-01 selects Vite, Axum/Tokio, SQLx and Utoipa; see [ADR 0001](adr/0001-foundation-tooling.md). P3-10 uses QuickJS compiled to WebAssembly in a separate [runner container](scripts.md).

## Alternatives considered

| Option | Good fit | Main cost | Judgment for this project |
|---|---|---|---|
| TypeScript UI + Rust backend/agent | Typed domain model, native agent distribution, portable computation core, explicit concurrency | Rust learning/iteration cost; two ecosystems; boundary contracts | Accepted |
| TypeScript UI + TypeScript backend | Shared types, one primary language, fast UI/API iteration | Runtime validation remains essential; computation/script jobs need process isolation; native agents include a runtime | Considered; not selected |
| TypeScript UI + Python/Django backend | Mature authentication/admin/ORM, data integrations and readable application logic | Still two ecosystems; interpreter packaging on agents; calculation portability needs extra work | Considered; not selected |
| TypeScript UI + Go backend | Straightforward services, concurrency and agent binaries | Another language; formula/browser sharing not as direct a path; still requires scripting isolation | Considered; not selected |

Rust's ownership/type system provides memory/thread-safety guarantees within its safety model. It does not enforce business authorization, correct SQL, sound financial rounding, transaction scope, or reliable backups. TypeScript types disappear at runtime; external API/connector data must be validated regardless. Python and Go also offer memory-managed environments. The choice is about engineering tradeoffs, not a binary secure/insecure label.

## Formula portability

A Rust formula library can be reused by server/worker processes and potentially compiled to WebAssembly for browser previews. That helps keep preview and authoritative results consistent, but precision, dates, locale, timezones, limits and language versions still need conformance tests. WebAssembly is a candidate, not required for the first release; a server preview endpoint can avoid maintaining two independent evaluators.

SQL pushdown is an optimization approved per function/connector. The expression specification remains authoritative. Exact decimal values and explicit serialization prevent JS floating-point differences from defining stored monetary results. The current mockup deliberately uses JavaScript numbers and is not production monetary arithmetic.

## JavaScript automation boundary

Rust services can dispatch script jobs to an isolated JavaScript worker. Only a scoped SDK crosses the boundary. Worker requests call the same authorized application services as API/MCP and have actor identity, deadlines, quotas and idempotency keys. Do not embed untrusted scripts directly into the manager's memory and assume the language VM is a sandbox. Node's own documentation explicitly warns that `node:vm` is not a security mechanism.

One script language keeps examples, debugging and operational support coherent. Python support can be a later runner plugin if there is a clear user need; it should not force the core to change languages.

## Modularity without unnecessary services

Rust workspace crates for domain types, formulas, catalog, connectors, policy, sync and jobs; separate binaries for manager, worker and agent. TypeScript packages for UI and generated client contracts. OpenAPI/JSON Schema or a similarly versioned contract generates client types; runtime validation remains required at trust boundaries.

Begin as a modular application. Split processes for isolation, deployment locality or workload needs—not because each module deserves a service. Release gate: one remote edit, formula/variable recalculation, reconnect/retry, and permission denial all work under fault injection before expanding connector coverage.

## Sources and local context

- [Rust safety model](https://doc.rust-lang.org/rustc/exploit-mitigations.html).
- [TypeScript handbook](https://www.typescriptlang.org/docs/handbook/).
- [Django](https://www.djangoproject.com/) is a Python framework; TypeScript/React can be its frontend.
- [Node VM warning](https://nodejs.org/api/vm.html).

The TekDocs frontend package was read during this discussion to identify available local browser-test tooling; it does not establish the backend's language or security architecture. No stack equivalence is assumed.
