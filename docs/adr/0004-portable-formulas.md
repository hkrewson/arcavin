# ADR 0004 — Portable formulas with stable references

Status: accepted and implemented locally, 2026-12-17.

Arcavin needs consistent formulas across future database adapters, references that survive renames, scoped variables and safe dependency changes.

Use a pure Rust formula crate for parsing, binding, dependency discovery and exact rational evaluation. Persist a versioned AST containing stable field/variable IDs. Render current names for editing; the UI calls server preview rather than implementing a second interpreter. Initial expressions support decimal arithmetic and ROUND. Typed literal variables have explicit table, dataset and workspace-global scopes.

Store formula definitions and dependency edges in metadata, transactionally with audit/outbox events and retry receipts. Reject cycles and invalid definitions before committing. Calculate virtual fields on server reads and write responses; do not provision physical formula columns or store a stale calculation cache. Round each formula's final output to the documented decimal scale before dependent formulas consume it.

This provides current values on reload without a worker or invalidation race. It costs evaluation time per read and does not push updates to other clients. P1-05 introduces durable work and notifications; future materialization must preserve these semantics and input revisions. The implementation bounds expression complexity and intermediate numeric size. Variables are shared configuration, never credentials.

See [language and API semantics](../formulas.md) for exact limits and deferred functionality.
