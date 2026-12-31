# ADR 0001 — foundation tooling and contract ownership

Date: 2026-12-16. Status: implemented for P1-01 within the accepted language architecture.

## Decision

Use a Rust Cargo workspace with `arcavin-api` and `arcavin-server`; React with TypeScript in an npm workspace; Vite for frontend development/build; Axum/Tokio for HTTP; SQLx for PostgreSQL; Utoipa for Rust-derived OpenAPI; openapi-typescript for generated client contracts. Pin toolchains and direct dependencies and retain both lockfiles.

Use Rust 1.100.1 and Node 24.22.1. TypeScript is pinned to 5.9.3 because openapi-typescript 7.13.0 declares a TypeScript 5.x peer requirement; do not force an incompatible TypeScript 7 installation. Other selected direct versions are recorded in manifests and lockfiles.

React is a client application; the Rust service remains the single authoritative backend. Next.js is not needed for the initial internal workspace. The generated client package is private; no npm namespace registration is needed to build locally. Portable runtime decoding remains separate from compile-time TypeScript types.

Development uses two PostgreSQL 17 fixture containers: managed storage and a synthetic external source. Separate database roles establish migrator/runtime and source-reader boundaries. Identity/policy and application tables are not implemented by fixture role setup. Init SQL is for empty development volumes, not an application migration framework.

The runtime API image runs without root, with a read-only filesystem and dropped Linux capabilities. All published development ports bind to loopback. The server exposes only system and health endpoints until identity/policy exists. CORS is not opened globally; Vite proxies same-origin requests.

Cargo can run in a pinned tools container, preserving source/registry/target/toolchain caches in separate mounts. This avoids requiring a host Rust installation and gives CI the same fallback path. The API runtime image uses a multistage release build; frontend development uses Vite. Production frontend serving, OIDC, key storage, agent protocol and the JavaScript isolation runtime are subsequent decisions.

## Consequences

Two real Rust packages are created now, rather than empty placeholders for every planned domain. Extract modules/crates when behavior requires them. The old mockup remains useful as a design reference but is not imported as production business logic. There is no JavaScript formula engine in the new application.

CI verifies generated contracts, Rust formatting/lints/tests, TypeScript, React build, browser behavior/accessibility and a real Compose smoke test. Container and operating-system packages must still receive regular maintenance; pinned development images do not imply immutable supply-chain attestation or production readiness.

References used during selection: [Vite guide](https://vite.dev/guide/), [Utoipa documentation](https://docs.rs/utoipa/6.0.0/utoipa/), and the registries recorded in the lockfiles.
