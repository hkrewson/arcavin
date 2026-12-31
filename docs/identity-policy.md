# Identity, policy and metadata — P1-02

Implemented locally on 2026-12-16. This is a development foundation, not a production security certification.

## Start using it

Start the Compose stack, then run `npm run dev:bootstrap` once. This creates an owner and workspace and writes a seven-day credential to `.local/owner.token` (directory 0700, file 0600, ignored by Git and Docker builds). The command refuses to overwrite a file or initialize an existing workspace catalog. It never prints the secret.

On the sign-in screen, expand **Use an API token** and paste the file's contents into **Access token**. The authenticated owner can rename the workspace. Tokens stay in page memory; reload and Disconnect clear them. Disconnect is local sign-out, not server revocation. No token is saved in browser storage. Access is rechecked on requests; Refresh access reloads the current role, token validity and workspace revision.

The initial owner credential expires after seven days. Before expiry, an owner can issue a replacement through the token API (maximum 720 hours) and revoke the old credential. For interactive sign-in, invitations and host-assisted recovery use [Studio accounts](studio-accounts.md). Bootstrap deliberately cannot reset an existing catalog.

## Policy rules

Every token belongs to one principal and one workspace. Human and service principals use the same server-side policy. A service identity never bypasses it.

| Role | Workspace read | Workspace administration | Table read | Record write | Schema change |
|---|---|---|---|---|---|
| Owner | Allowed | Allowed | Allowed | Allowed | Allowed |
| Editor | Allowed | Denied | Explicit grant | Explicit grant | Denied |
| Viewer | Allowed | Denied | Explicit grant | Denied | Denied |

These are ceilings, not automatic token powers. Each operation must also be included in the token's scopes: `workspace_read`, `workspace_manage`, `table_read`, `table_write`, `table_schema`. An optional list of table IDs narrows table access further. Even an owner's token cannot bypass its scope or table ceiling. Table-limited tokens cannot administer a workspace. Grants cannot exceed the target role or issuing token's scopes. An empty grant revokes table access. No grant means no table access for editors/viewers.

Owners manage principals, token issuance/revocation and table grants through the API. The UI now also exposes P1-03 managed tables and record editing. Studio supports human account and table grant administration. API token administration remains programmatic. See [managed data](managed-data.md) for record/schema permission requirements. Catalog listing currently returns at most 1,000 visible tables; pagination is deferred to the catalog work.

## API

All endpoints below require `Authorization: Bearer <token>`. Responses use `Cache-Control: no-store`; mutation bodies reject unknown properties. See the generated OpenAPI document for exact types.

| Method | Path under `/api/v1` | Behavior |
|---|---|---|
| GET | `/me` | Current identity, role, scopes, table ceiling and expiry |
| GET / PATCH | `/workspaces/{workspace}` | Read or rename with `name` and `expected_version` |
| POST | `/workspaces/{workspace}/principals` | Create human/service principal and membership |
| GET / POST | `/workspaces/{workspace}/tokens` | List safe metadata or issue one-time raw secret |
| DELETE | `/workspaces/{workspace}/tokens/{token}` | Revoke credential |
| GET | `/workspaces/{workspace}/tables` | List visible catalog registrations |
| GET | `/workspaces/{workspace}/tables/{table}/permissions` | Effective read/write/schema permissions |
| PUT | `/workspaces/{workspace}/tables/{table}/grants/{principal}` | Replace explicit table actions |

Token issuance accepts `principal_id`, `label`, `scopes`, optional `table_ids`, and `expires_in_hours` (1–720). New tokens are shown once. Listing never returns a raw token or its hash. A token is 32 cryptographically random bytes encoded after `avm_`; only its SHA-256 digest is persisted. This is high-entropy token verification, not password hashing.

Missing, malformed, duplicate, unknown, expired, revoked or disabled-identity credentials are denied. Invalid credentials yield 401; denied workspace operations yield 403; hidden/missing table resources yield 404; invalid input yields 400; stale revisions yield 409; storage failure yields a sanitized 503. Public liveness, readiness, system status and OpenAPI expose no workspace data. Metadata readiness checks the complete embedded migration version/checksum set.

## Persistence and transactions

`crates/domain` defines typed immutable UUID identifiers. Names are editable display values; rename does not change identity. `crates/policy` holds pure permission decisions. `crates/metadata` owns catalog/identity SQL and transaction boundaries. HTTP handlers only adapt requests to those services; the MCP adapter calls these routes under the configured token.

SQLx embeds numbered migrations from `crates/metadata/migrations`. The separate `arcavin-admin migrate` process runs as the migration role before API startup. Runtime does not migrate schemas and has no DDL permission. Each future migration must be a new file; never edit an applied migration. The migration role owns the ledger and metadata objects. Public schema creation is revoked.

Every protected mutation opens one transaction, rechecks current token/identity/membership under row share locks, applies policy and writes its change, audit event and outbox event together. The event UUID connects audit and outbox. Workspace rename updates only the expected revision; concurrent stale saves fail. A failed event insert rolls back the entire mutation. Outbox delivery, event consumers and generalized retry idempotency are later packages; no delivery guarantee is claimed yet.

Revocation and role changes apply to subsequent requests. A read already in flight may finish; a protected mutation holds its authorization locks through commit, ordering it against concurrent revocation. The database/runtime credential is trusted infrastructure: authorization currently lives in the Rust service, not PostgreSQL row-level security. Direct database administrators can bypass application policy and must be restricted operationally.

## Verification

`npm run test:identity` creates a unique temporary database and API container using the disposable Compose fixture. It applies migrations twice, tests bootstrap refusal, roles, grants, scope ceilings, workspace isolation, expiry, revocation, identity disabling, role downgrade, conflict handling, atomic audit/outbox rollback, restart persistence, checksum drift and secret redaction. It removes its temporary container/database/token file in a finally block. The development workspace is not reset.

Rust tests cover the policy rules and authentication rejection before input parsing or database access. Browser tests cover owner/viewer states, memory-only credentials, save conflicts, storage errors, malformed responses, keyboard sign-in and accessibility at desktop/mobile widths. These complement—not replace—later threat modeling, security review, rate limiting, TLS deployment, operational backup/restore and recovery work.
