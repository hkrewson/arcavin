# Developing Arcavin

P1-01 through P1-03 provide React, a Rust API, authenticated workspace access, scoped tokens, versioned metadata migrations, generated contracts and disposable PostgreSQL fixtures. The workspace also supports formulas, remote agents, published interfaces and opt-in automation actions. See [Phase 3 acceptance](phase-3-acceptance.md) for the verification sequence. The static `mockup/` remains a design reference.

## Prerequisites

Docker with Compose v2 and BuildKit is enough to run the full development stack. For host-side frontend development and checks, use Node 24.22.1 and npm 11 (`.nvmrc`, package.json). Native Rust is optional: `scripts/cargo.sh` uses installed Cargo when present, otherwise the pinned Rust container. `ARCAVIN_RUST_DOCKER=1` forces container builds.

Rust 1.100.1 is pinned in `rust-toolchain.toml` and the build/tools containers. npm and Cargo lockfiles are checked in as project artifacts. Private package names do not require publishing or an npm organization.

## Start from a fresh checkout

```sh
docker compose up --build -d --wait --wait-timeout 180
```

The first run downloads dependencies and builds the API. No `.env` is required. Compose supplies explicitly disposable fixture credentials, creates isolated named volumes, and publishes ports only on localhost:

| Service | Address |
|---|---|
| React application | http://127.0.0.1:5173 |
| Rust API | http://127.0.0.1:8080 |
| Managed PostgreSQL | 127.0.0.1:55432 / arcavin |
| Synthetic source PostgreSQL | 127.0.0.1:55433 / source_fixture |

Run `npm run dev:bootstrap` once after startup to create the first owner and workspace. The seven-day token is saved in `.local/owner.token` with owner-only permissions. Choose **Use an API token** on the sign-in screen. Keep this token out of version control. Bootstrap refuses existing workspaces/files. See [identity and policy](identity-policy.md) for token renewal and current recovery limits.

After a password login, Studio opens Tables with a grid and contextual record editor. The web development server proxies `/api` and `/health` to Rust, avoiding permissive development CORS.

Use `docker compose logs --tail 100 api web` for application logs and `docker compose ps` for health. Stop with `docker compose down`; named data volumes are preserved. `docker compose up --build -d --wait` resumes the stack and rebuilds changed backend code. Web source edits reload through Vite. Do not remove volumes unless their data is disposable.

To change ports, copy `.env.example` to `.env` and adjust `ARCAVIN_*_PORT`. Host-side Vite can set `ARCAVIN_API_TARGET` if the API port changes. Smoke checks use `ARCAVIN_SMOKE_URL` and `ARCAVIN_WEB_URL` overrides. Secrets or valuable data do not belong in these fixtures. The development Compose configuration is not a production deployment.

## Work on the frontend locally

```sh
npm ci
docker compose up --build -d --wait database source api
npm run dev
```

If the Compose `web` service is already running, stop it with `docker compose stop web` before using host Vite on the same port. Host and container `node_modules` are separated by a Docker volume.

For a native backend, start `database` and `source`, run `docker compose run --rm migrate`, then set `DATABASE_URL` to the development app connection from `.env.example` and run `cargo run --locked -p arcavin-server`. Cargo does not automatically read `.env`. The native server binds to 127.0.0.1:8080 by default. Never log the connection string.

## Contracts and checks

The authoritative DTOs and endpoint metadata live in `crates/api`. Utoipa derives OpenAPI; the exporter emits `contracts/openapi.json`; openapi-typescript derives `packages/api-client/src/generated.ts`. Do not edit generated files manually.

```sh
npm run api:generate
npm run api:check
./scripts/cargo.sh fmt --all -- --check
./scripts/cargo.sh clippy --workspace --all-targets --locked -- -D warnings
./scripts/cargo.sh test --workspace --locked
npm run typecheck
npm run build
npx playwright install chromium
npm run test:browser
npm run test:smoke
npm run test:recovery
npm run test:managed
npm run test:managed:browser
npm run test:formula
npm run test:formula:browser
npm run test:jobs
npm run test:jobs:browser
```

`npm run check` groups contract drift, TypeScript checks and the production frontend build. Browser tests run an isolated Vite instance on 5175 and intercept API responses to exercise loading, error, malformed response and recovery states. Smoke checks require the running Compose stack and test the real API/proxy and database permissions. The recovery check briefly stops only this project’s managed fixture database, verifies degraded readiness and healthy liveness, then restarts the database in a finally block. Set `ARCAVIN_CHROMIUM_PATH` only when intentionally using an existing compatible browser binary.

The GitHub Actions workflow repeats these checks, starts the stack and runs smoke tests. It has been authored locally; a hosted CI run requires publishing the repository.

## Database ownership

Managed initialization creates `metadata` and `workspace` schemas owned by `arcavin_migrator`. The `arcavin_app` runtime role is not a superuser and cannot create tables. The separate `migrate` service applies embedded SQLx catalog migrations before API startup. Runtime gets explicit DML grants only; see `crates/metadata/migrations`. Existing data volumes migrate without being reset. Bootstrap superusers only initialize disposable databases.

The separate source fixture contains two synthetic Inventory records and a SELECT-only `arcavin_source_reader` account. P1-06 can connect an optional agent using `npm run dev:agent`; see [agents](agents.md). SQL initialization scripts run only when a PostgreSQL data volume is first initialized. Editing those files does not migrate an existing database; introduce explicit migrations for future changes.

## Current boundaries

Health, system metadata and OpenAPI are public. Workspace metadata and administration require bearer credentials and shared Rust policy. Managed table/field creation, safe renames and record CRUD are implemented. Managed formula preview/save, scoped variables and dataset creation are implemented. No external schema mutation, relationship or script endpoint exists yet. The Access UI uses in-memory tokens; password/SSO and automated owner recovery are not implemented. All services remain local during development.

The identity integration check uses its own temporary database and container and removes them afterward. It does not reset the development workspace. Keep every applied migration immutable; create a new numbered migration for changes. A checksum mismatch fails migration and readiness. No down-migration or automatic destructive repair is provided.

See [managed data](managed-data.md) for migration 0002, UUID-derived physical storage, command receipts and revision conventions. The managed browser check reserves local port 5176, uses an isolated fixture and captures evidence without modifying the development workspace.

See [formulas and variables](formulas.md) for migrations 0003/0004 and language semantics. The formula browser check includes the managed and identity checks, uses isolated fixtures, and captures desktop/mobile evidence.

P1-05 starts a separate `worker` service using the application image and runtime role. See [background processing](background-processing.md) for durable leases, generation fencing, retry behavior, live checks and worker operations. API readiness does not depend on the worker.

P1-06 adds `npm run test:agents` and the optional `agents` Compose profile. Keep the development CA and keys under ignored `.local/agents`. Development/test Rust profiles retain line-table backtraces and disable incremental compilation to avoid oversized Docker build artifacts. If disk space is exhausted, `./scripts/cargo.sh clean --profile dev` removes only rebuildable Arcavin targets; never delete database volumes to recover build space.

## Inward snapshot synchronization

After starting the stack and enrolling the fixture agent, run `npm run dev:sync` to create/refresh Inventory mirror. `npm run test:sync:browser` exercises isolated snapshot and Studio behavior. See [inward synchronization](inward-sync.md) for protocol version 2 upgrade requirements and limits.

Run `npm run test:sync:capacity` for isolated full and incremental boundary checks on PostgreSQL, MySQL and SQLite. The [capacity baseline](phase-8-baseline.md) describes prerequisites, evidence and the separate catalog comparison.

## Relationships

Run `npm run dev:relationships` after migrating the local stack to create the parent/child fixture. Run `npm run test:relationships` for isolated native/platform/mirror integration coverage. See [relationship commands](relationships.md).

## Studio relationship workflows

`npm run test:studio` exercises the real relationship graph, related-record panels, source discovery and mirror controls with disposable server/database/agent fixtures. It requires the same running development database/source services and browser installation as `test:sync:browser`. Browser evidence is saved under `docs/evidence/p1-09/`. See [Studio workflows](studio-workflows.md) for the user path and current limits.

## Phase 1 acceptance

Run `npm run test:migrations` against the development database service to rehearse a populated upgrade and transaction rollback in an isolated database. The identity harness checks migration drift and recovery on its own API and database. The [acceptance report](evidence/p1-11/acceptance.md) contains the full sequence, observations and remaining site checks.
