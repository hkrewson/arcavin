# Arcavin

**A workspace for connected data.**

Arcavin is a self-hosted relational workspace. People can organize data in tables, connect records across tables, calculate values, build dashboards and automate tasks. Agents can refresh local copies of selected PostgreSQL, MySQL and SQLite data while preserving local annotations.

[Roadmap for Phases 11–18](docs/roadmap.md) · [Delivery backlog](docs/backlog.md) · [Current work](docs/phase-11.md) · [Local cutover and owner access](docs/arcavin-rebrand.md)

## Implementation history

P1-01 through P1-11 have passed local checks: authenticated workspaces, scoped permissions, typed PostgreSQL tables, field creation/renaming, and record CRUD through a compact grid and contextual editor. Studio supports [CSV import, export and bulk operations](docs/csv-and-bulk.md). Managed writes have revision checks, durable retry receipts and transactional audit/outbox recording. Portable decimal formulas, rename-safe references, scoped variables and dependency tracking are implemented. In [Studio → Sources](docs/agents.md#studio-administration--p2-07), owners can register certificate-bound agents, rotate or revoke enrollment, manage PostgreSQL, [MySQL and SQLite connections](docs/connectors.md) and run read-only discovery. Database credentials and table allowlists stay on the agent host. Managed mirrors support full and incremental transfers, interval scheduling and warehouse conflict detection; see [inward synchronization](docs/inward-sync.md). Persistent occurrences, checked native relationships, platform links and contextual record creation are implemented through the API/CLI; see [relationships](docs/relationships.md). Studio now provides live graph authoring, related-record panels, source discovery and mirror settings; see [Studio workflows](docs/studio-workflows.md). Isolated JavaScript actions support automation and preparation previews. See [agent setup](docs/agents.md). A separate Rust worker performs durable recalculation, and open clients refresh through authenticated live checks. Open editor drafts are preserved. See [background processing](docs/background-processing.md). See [formulas and variables](docs/formulas.md).

See the [Phase 11 roadmap](docs/phase-11.md), [Phase 10 acceptance report](docs/phase-10-acceptance.md), [Phase 10 roadmap](docs/phase-10.md), [Phase 9 acceptance report](docs/phase-9-acceptance.md), [Phase 9 roadmap](docs/phase-9.md), [Phase 8 acceptance report](docs/phase-8-acceptance.md), [Phase 8 roadmap](docs/phase-8.md), [Phase 7 acceptance report](docs/phase-7-acceptance.md), [Phase 7 roadmap](docs/phase-7.md), [Phase 6 roadmap](docs/phase-6.md), [Phase 5 roadmap](docs/phase-5.md), [Phase 4 acceptance guide](docs/phase-4-acceptance.md), [Phase 4 roadmap](docs/phase-4.md), [Phase 3 acceptance report](docs/phase-3-acceptance.md), [Phase 3 roadmap](docs/phase-3.md), [Phase 2 roadmap](docs/phase-2.md) and [grid and field guide](docs/managed-data.md).

## Run locally

With Docker and Compose available:

```sh
docker compose up --build -d --wait --wait-timeout 180
```

For password sign-in and user administration, see [Studio accounts](docs/studio-accounts.md) and [Groups and access rules](docs/access-control.md).

Run `npm run dev:bootstrap` once to initialize the owner. Its seven-day token is written privately to `.local/owner.token`; choose **Use an API token** on the sign-in screen to connect. See [identity and policy](docs/identity-policy.md) for expiry, renewal and current limits.

Open [Arcavin](http://127.0.0.1:5173). After signing in, use **Tables → New table → + → Add record**. The [system API](http://127.0.0.1:8080/api/v1/system) and [OpenAPI document](http://127.0.0.1:8080/api/v1/openapi.json) are available locally. Fixture credentials are intentionally public and disposable; all published ports bind to localhost.

Stop with `docker compose down` to retain data volumes. See [development instructions](docs/development.md) for host development, configuration, diagnostics and checks. Rust installation on the host is optional.

## Stack and layout

- **TypeScript/React:** `apps/web`, built with Vite.
- **Rust:** `crates/domain`, `crates/policy`, `crates/metadata`, `crates/managed`, `crates/api`, `bins/server` and `bins/admin`, using Axum/Tokio and SQLx.
- **API contracts:** `contracts/openapi.json` and `packages/api-client`, generated from Rust.
- **Development infrastructure:** `compose.yaml`, `ops/`, and synthetic `tests/fixtures/`.
- **MCP** provides seven scoped tools through a [Rust stdio adapter](docs/mcp.md).
- **JavaScript scripting** has a [typed contract and checked examples](packages/script-sdk/README.md). The [isolated automation runner](docs/scripts.md) is opt-in.

## Verify

Use Node 24.22.1 and npm 11:

```sh
npm ci
npm run check
./scripts/cargo.sh fmt --all -- --check
./scripts/cargo.sh clippy --workspace --all-targets --locked -- -D warnings
./scripts/cargo.sh test --workspace --locked
npx playwright install chromium
npm run test:browser
npm run test:smoke
npm run test:managed
```

Smoke checks require the running Compose stack. Browser tests launch a separate frontend and test connection/error/empty states using intercepted responses. See [GitHub Actions and release images](docs/github-actions.md) for checks, schedules and tag publication. For contract changes, run `npm run api:generate` and include both generated artifacts.

## Project documents

- [Architecture](docs/architecture.md) and [first implementation phase](docs/phase-1.md)
- [Decision register](docs/decisions.md) and [language rationale](docs/language-choices.md)
- [Managed tables and record guide](docs/managed-data.md)
- [Managed storage decision](docs/adr/0003-managed-storage-and-commands.md)
- [P1-03 verification evidence](docs/evidence/p1-03/report.json)
- [Identity and metadata decision](docs/adr/0002-identity-and-metadata.md)
- [P1-02 verification evidence](docs/evidence/p1-02/report.json)
- [Foundation tooling decision](docs/adr/0001-foundation-tooling.md)
- [API contract](docs/api-contracts.md)
- [P1-01 verification evidence](docs/evidence/p1-01/report.json)
- [Relationship graph](docs/relationship-graph.md) and [UI design contract](docs/design-contract.md)
- [Name and namespace findings](docs/naming.md)

The [original interactive mockup](mockup/index.html) remains separate from the new application. It contains simulated data and workflows that are not yet implemented in the backend. Open it directly or serve the repository with `python3 -m http.server 8767 --bind 127.0.0.1` and visit `/mockup/`.

This repository is the authoritative project workspace; HomeLab retains the original planning snapshot. No public package or domain is registered by this code. The project license and public publication remain undecided.

See the [P1-11 acceptance results and remaining site checks](docs/evidence/p1-11/acceptance.md). The separate [homelab profile](docs/homelab.md) includes HTTPS, private credentials and encrypted backup/restore. Run `npm run build:homelab` and `npm run test:homelab` for the isolated rehearsal. See [homelab alpha readiness](docs/homelab-readiness.md) before moving data.
