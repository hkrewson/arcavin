# Agents and database connectivity

See [destination administration](destinations.md) for independent PostgreSQL destination credentials and permissions.

See [MySQL and SQLite host configuration](connectors.md) for P2-08. PostgreSQL remains the default.

Implemented locally on 2026-12-17. Arcavin now has certificate-bound agent enrollment, an outbound mTLS connection, source routing, and PostgreSQL discovery/read requests. Studio provides administration through **Sources**. P1-07 adds managed mirror imports through the [inward synchronization path](inward-sync.md). Remote writes remain deferred. Agent protocol envelopes use version 2. The [pair snapshot negotiation](pair-snapshot-protocol.md) uses separate per-engine offers. The optional [snapshot transfer handshake](snapshot-transfer.md) preserves existing polls. Larger snapshots for [PostgreSQL](postgres-snapshots.md) and [MySQL or SQLite](mysql-sqlite-snapshots.md) require explicit enablement.

## Studio administration · P2-07

Open **Sources** as a workspace owner with unrestricted workspace management access. See [Studio administration](studio-administration.md) for connection filters and mirror status.

1. **Agents** lists registrations, enrollment expiry, last contact, revocation and attached connections. Refresh for current status. A recent poll means the gateway heard from the host in the last minute according to the browser clock.
2. Select **Register agent** and give the host a unique name. Supply the SHA-256 fingerprint of its signed client certificate. Studio accepts hex digits with or without colon separators. On the agent host, compute it from the public certificate with `openssl x509 -in agent.crt -noout -fingerprint -sha256`. Enter only the fingerprint after the equals sign.
3. Copy or reveal the one-time token privately. Transfer it to the agent’s restricted `enrollment_file` using a secure channel. Start the agent with the [host configuration](#local-development) and refresh Agents. Closing the dialog discards Studio’s copy. If the token expires or is lost, use **Rotate enrollment** and select the current fingerprint to reissue it.
4. For [automatic registration](#p275-01--automatic-connection-registration), configure the agent environment and skip manual entry. For manual connections, **Connections → Add connection** registers a database type, an enrolled agent, a display name and the exact local source alias from its configuration. Keep the database URL file, credentials, TLS configuration and allowed tables on that host. Restart the agent after changing host configuration.
5. **Test connection** starts read-only discovery under **Import tables**. Check the returned schemas and readable status. A failed lookup may indicate a missing alias or unsuitable database privileges. No mirror is created by the test. Select a readable table, provide a mirror name, then create it and start the first sync. See [inward synchronization](inward-sync.md).

Renaming a connection preserves its agent and alias. Register a separate connection when changing the routing target. Disabling a connection cancels pending and running requests. Existing warehouse records remain available. Scheduled attempts may report an authorization error until the connection is enabled again. A configuration change can invalidate a sync already in progress.

Rotation immediately invalidates enrollment and cancels requests. Revocation permanently blocks that registration. Review the listed connections and type the exact agent name to confirm either action. Studio checks the version before applying changes.

[Agents](evidence/p2-07/agents-1440.png) · [Connections](evidence/p2-07/connections-1440.png) · [Mobile](evidence/p2-07/connections-390.png)

## Processes and trust

- **Arcavin Server** exposes authenticated workspace administration and read-request APIs.
- **Agent gateway** is a separate Rust process using the server image and database. It exposes only `/agent/v1/*` over mTLS. The ordinary API listener does not mount those routes.
- **Arcavin Agent** runs on a database host and connects outbound. It needs no inbound listener, Docker socket or managed-database credential.
- **Database connectors** run inside the agent. A colocated agent can handle sources on the main server's host using the same protocol.

The mTLS listener verifies a CA-signed client certificate, extracts its SHA-256 fingerprint from the TLS connection, and looks up the enrolled identity. Headers cannot supply or override that identity. Client certificates must have appropriate client usage; a trusted CA alone does not enroll a host. Each request rechecks enrollment/revocation in the database. TLS handshakes have a five-second limit, connections a fifteen-second limit, and at most 128 concurrent connections. Each connection handles one request, so certificate validity is rechecked on the next handshake.

The agent verifies the manager's CA and hostname, requires HTTPS, disables HTTP redirects and system proxies, and bounds requests and response sizes. PostgreSQL connections default to certificate and hostname verification (`verify-full`). An explicit per-source `allow_plaintext: true` exists for a deliberately trusted local network; only the synthetic development fixture uses it by default.

Management endpoints still follow the existing local API transport. Put that listener behind HTTPS before exposing it beyond a trusted local host; agent mTLS does not secure the separate user API.

## Enrollment, rotation and revocation

An operator provisions a server certificate and agent client certificate using their CA. The CA private key stays outside the running services. Automated CSR signing/renewal is not implemented.

An owner registers a name and the lowercase SHA-256 fingerprint of the client certificate's DER bytes. The server returns a random 256-bit bootstrap token once, stores only its hash, and gives it a fifteen-minute lifetime. Only the named certificate can consume it, exactly once. Enrollment and its audit/outbox records commit together. Agents poll first on startup, allowing recovery when an enrollment response was lost without replaying a consumed token.

Rotation requires the current agent revision and a new certificate fingerprint; it immediately invalidates the old identity, cancels outstanding jobs, and issues another short-lived bootstrap token. It can also refresh enrollment for the same certificate when deliberately requested. Revocation disables the identity and cancels outstanding jobs. Disabled/rotated/revoked sources cannot accept late results. Revoked identities cannot be reactivated through enrollment; register a replacement.

Certificate distribution, CA rollover and certificate expiry remain operator responsibilities. `last_seen_at` records an authenticated poll; it is not proof that every source is reachable. A compromised agent can fabricate data for its own sources. Authentication establishes provenance, not source-data truth. The server validates result shape, limits and cursor advancement but does not independently verify remote database contents.

## P2.75-07 · Review existing mirrors

Deploy Studio, server, gateway, worker and agents together. This uses migration 23 and extends the read-only relationships request to accept a single table. Previously enrolled agents retain their local connection and table allowlists. Existing mirrors remain unchanged until an owner applies a mapping.

Studio compares the [current mapping with a fresh inspection](studio-administration.md#review-an-existing-mirror). An owner may include one other mirror on the same connection to check for declared relationships. The server validates the inspection, source identity, table and mirror versions, both endpoints and selected columns before accepting a change. See [schema evolution and API details](inward-sync.md#reviewed-schema-changes).

## P2.75-06 · Import related tables

Apply migration 23 and upgrade the server and agents together before using [multi-table import](studio-administration.md#import-related-tables). Existing mirrors stay unchanged. PostgreSQL, MySQL and SQLite agents inspect declared foreign keys in a read-only transaction. Both endpoints must be selected and allowed. Credentials stay on the agent.

An unrestricted workspace owner can request `POST /api/v1/workspaces/{workspace}/sources/{source}/requests` with a fresh `request_id` and `operation: {operation: "relationships", tables: [{schema, table}, ...]}`. Poll the returned job as for discovery. Review its tables and foreign_keys. Each key identifies child and parent table references plus child_column and parent_column. Only compatible single-column references to a supported primary key qualify. Composite, unique-only and cross-connection references are excluded. Discovery rejects more than 100 candidate single-column constraints on one child or more than 100 compatible links overall.

Submit `POST /api/v1/workspaces/{workspace}/mirrors/batch` with a separate `request_id`, `source_id`, the completed job ID as `discovery_id`, `dataset_id`, `incremental`, `interval_minutes`, `tables` and `relationships`. Use the same actor and source within two minutes of starting discovery. Supply every reviewed table exactly once as `{source_table, name, columns: [{source, name}, ...]}` using the original column metadata for each source. Pass the approved subset of foreign_keys or an empty list. Keep both participating fields for each approved key. Retry an uncertain submission with the identical body and request ID to recover the original table_ids and relationship_ids.

## P2.75-05 · Choose columns and map fields

Upgrade the server, worker, gateway, Studio and agents together. Migration 22 adds a nullable column mapping to each mirror. Existing mirrors and API clients that omit `columns` retain full-table behavior.

In **Sources → Import tables**, choose a discovered table. Studio selects all supported columns initially. Use **Key only** to start with the required primary key, then select the columns you need. **Select all** includes all supported columns, even when search hides some. Unsupported types stay unchecked. A missing, composite or unsupported primary key still prevents import.

Choose unique destination names and a dataset. Arcavin infers the destination type. **Preview rows** shows the selected source values under their original names. Check the mirror name, sync method and interval before **Create mirror**. Leave the interval blank for manual sync. Use **Sync now** to publish the first snapshot. [See the field mapping screen](evidence/p2.75-05/mapping.png).

Field names may be changed after publication. Each field retains its source column identity. Use [source schema review](studio-administration.md#review-an-existing-mirror) to add columns after the mirror has been provisioned. Newly added columns stay outside an explicit selection. A missing selected column or a change to its reported type, nullability or key membership stops publication and preserves the last successful snapshot.

### API configuration

For a mirror, pass `dataset_id` and an ordered `columns` array. Each entry combines the exact source descriptor returned by discovery and the destination name. For example, a one-field selection can be expressed as follows.

```json
[{"source":{"name":"id","data_type":"int8","primary_key":true,"nullable":false},"name":"Stock ID"}]
```

For a read request, pass the source descriptors directly as `operation.columns`. The agent rechecks the descriptors against the source catalog before reading. Selected values alone are requested, transferred, hashed and staged. An explicit empty list is invalid.

Column selection controls what this import copies. Discovery still exposes column metadata. An authorized owner can issue another read with different columns. Restrict source grants and agent allowlists separately.

## P2.75-04 · PostgreSQL integer keys

Preview and mirror tables with one native `smallint`, `integer`, `bigint` or `uuid` primary key. Serial and identity columns work when their underlying type meets that requirement. Upgrade both the server and agent, then run **Discover tables** again. Existing UUID mirrors retain their IDs.

Integer keys use the same stable record mapping as the other integer connectors. Treat `next_cursor` as opaque. Studio shows the original value as exact text. The agent orders rows by the numeric key. A key type change counts as schema drift and requires a new mirror.

## P2.75-03 · Preview before import

Under **Sources → Import tables**, discover tables and select a compatible table. Selection shows metadata. **Preview rows** requests actual source data, using the current column selection, using the enrolled agent and the existing owner-only read endpoint. Use a suitably restricted reporting source for sensitive datasets.

Each page contains up to 10 rows in ascending primary-key order. **Next page** passes the agent cursor unchanged. **First page** starts a fresh read. Changes to the database between pages can affect the sample. Decimal and integer values retain their exact text. Studio marks nulls and empty strings separately. A sample cannot establish that a complete snapshot will fit the import limits.

Closing the dialog clears the sample from Studio and stops polling. An already dispatched read can finish. Results follow the agent queue retention rules below. Previewing creates no mirror, changes no schedule and keeps the draft mirror settings intact.

## P2.75-02 · Browse source tables

Upgrade the server and agent before enabling schema discovery. Existing exact table lists work unchanged. For a dedicated reporting schema, replace `ARCAVIN_SOURCE_CATALOG_TABLES` with `ARCAVIN_SOURCE_CATALOG_SCHEMAS=reporting` in the agent environment and recreate the agent container. JSON configuration can use `"schemas": ["reporting"]` in place of `tables`.

**Scope grants access.** A schema includes current and future tables accessible to the agent account. Use a dedicated read-only account with restricted grants. Keep an exact table list for sensitive or mixed schemas. SQLite schema scope exposes ordinary tables in the mounted file. Changing filters in Studio has no effect on agent permissions.

1. From **Sources → Agents**, choose **View connections** to filter by host. Select **Test connection** on a connection or use **Import tables** and choose a source grouped under its agent.
2. **Discover tables** reads metadata. Schema discovery lists up to 16 tables per page in schema and table order. **Load more tables** continues from the last name. Search and schema filters apply to loaded results. Repeat discovery after schema changes because each page uses a separate transaction.
3. Select a table to inspect columns, types and keys. **Ready only** hides incompatible definitions. Compatibility does not guarantee that every row is valid or fits the snapshot limits.
4. Choose a mirror name and create one mirror at a time. Run **Sync now** for an immediate first snapshot. Discovery alone never imports rows or schedules a sync.

The first request uses `{"operation":"discover"}`. When the discovery output includes `next_table`, send a fresh request ID with `{"operation":"discover_more","after":{"schema":"reporting","table":"items"}}` using that exact cursor. The agent checks schema scope on every request. Exact table lists return in one response.

## P2.75-01 · Automatic connection registration

An enrolled agent can advertise connections to Studio on each authenticated poll. This registers connection metadata only. Database access begins with a requested discovery or read. The owner still chooses which tables to mirror and when to synchronize them.

1. Upgrade the server, gateway and worker with migration 21 before enabling this option on a new agent build. Upgrade Studio to see connection states. Existing manual connections and the original version 2 polls remain supported.
2. Keep the enrollment, identity, gateway URL and trust settings in `config.json`. Its `sources` list is optional for environment-only setups. Give the agent a network route to the database or a read-only mount for SQLite.
3. Copy [the example](../ops/homelab/agent.env.example) to `$AGENT_DIR/.env` on the agent host. Restrict the directory to the operator and the file to mode 0600. Use a different alias from any manual connection. Set `ARCAVIN_AUTO_REGISTER_SOURCES=true`. The supplied Compose file loads this optional file. Other launchers must pass the variables to the process.
4. Recreate the agent to pick up environment changes. Keep the same Compose project, overlays and environment as the existing agent. For the standalone file run `RUN_UID=$(id -u) RUN_GID=$(id -g) docker compose -f ops/homelab/agent.yaml up -d --force-recreate agent` with `AGENT_DIR` and `ARCAVIN_IMAGE` exported.
5. Open **Sources → Connections**. The list refreshes every ten seconds while visible. **Agent configured** identifies advertised sources. Choose **Test connection** to check table access. Registration alone does not indicate a successful database login.

### Source settings

Use `ARCAVIN_SOURCE_<KEY>_<SETTING>`. Keys contain 1–64 uppercase ASCII letters or digits. Their lowercase form becomes the stable local alias. Define at most 32 sources per agent, including manual sources. Unknown settings, duplicate local aliases and invalid combinations prevent startup.

| Setting | Meaning |
|---|---|
| TYPE | `postgresql`, `mysql` or `sqlite` |
| NAME | Optional initial display name, unique within the workspace. Defaults to the alias. Rename in Studio after registration. |
| TABLES | Choose either TABLES or SCHEMAS. For TABLES use a comma-separated list of up to 100 exact names such as `public.items,public.tags`, `inventory.stock` or `main.books`. Use letters, digits, underscores or hyphens in each identifier. Wildcards are rejected. |
| SCHEMAS | Up to 32 distinct comma-separated schema names. Use letters, digits, underscores or hyphens. SQLite accepts only `main`. |
| HOST, DATABASE, USERNAME | Required for network connections. Use a dedicated read-only role and the database certificate hostname. |
| PORT | Defaults to 5432 for PostgreSQL or 3306 for MySQL. |
| PASSWORD_FILE or PASSWORD | Supply exactly one for network connections. Prefer an absolute file path inside the container. File contents are read at startup and on each request. Direct values appear in the container environment and may appear in inspection output. |
| CA_FILE | Optional absolute path to a trusted CA for network connections. Both drivers verify TLS. |
| FILE | SQLite only. Use an absolute path inside a read-only mount. Include any required journal files. |

Only alias, initial name, connector and a destination digest travel in the inventory. Keep secrets out of names. The digest covers the driver and configured host, port, database and username, or the SQLite path. Password rotation preserves the binding. A replacement database behind the same address or file path is indistinguishable. Use a new alias for a replacement source.

### Changes and recovery

- Repeated polls preserve source IDs, owner renames and disabled states. Manual connections remain independent. Name conflicts, reserved manual aliases and exhausted capacity produce a registration warning on the agent. Resolve the conflict and check Connections again.
- A successful poll without a previously advertised alias marks it **Removed from agent**. A changed digest or driver marks it **Destination changed**. Either disables reads and cancels queued or leased work. Mirrors and local fields remain. A disconnected agent has a stale heartbeat until it polls again.
- Restore the original definition and explicitly **Enable** the connection to resume. For a different destination, choose a new alias, display name and mirror. Disabled and missing sources count toward the 32-source limit.
- To withdraw all advertised sources, remove their environment variables and recreate the agent. A legacy poll also withdraws advertised sources. Before rolling back to an older server, pause automatic connections and keep their aliases separate from manual routes.

## Sources and requests

Database URLs and passwords stay on the agent host and are never supplied in server requests, returned by the API, or stored in manager metadata. Keep configuration, private keys, enrollment tokens and URL files restricted to the agent operator (the development scripts use mode 0600 and private directories). These files are not application-encrypted; protect their host/storage appropriately.

The manager registers a source's agent ID and local alias. The agent maps that alias to local connection settings and an explicit list of tables or schemas. A manager cannot turn a job into arbitrary SQL, choose another database URL, read an arbitrary file or route it through a different agent. Unknown aliases and tables fail closed. A workspace owner with an unrestricted `workspace_manage` token is required for all source administration and reads in this milestone; table grants do not currently delegate source access.

Requests carry a protocol version, source, operation, cursor and bounds. They are durable, idempotent by requester/request UUID, and expire after two minutes. A poll claims one request with a twenty-second lease and a random lease token; disconnected requests can be claimed again, up to three attempts. Repeating the exact completed response with the same lease is safe. Wrong-agent, stale-lease, mismatched-shape and altered replay results are rejected. Disabling a source cancels pending/running work; revoked agents and disabled sources also prevent retrieval of their prior results.

The queue rechecks the requesting identity/token before dispatch. Result retrieval always requires current workspace management authority. An already dispatched read may finish after its requesting token is revoked, but that token cannot retrieve results. Jobs/results older than their expiry plus one hour are purged when their agent polls. Offline-agent retention and a general cleanup scheduler remain operational follow-up work; this is a short-lived read-request queue, not the P1-07 sync ledger.

## PostgreSQL behavior

Each request opens a bounded connection and repeatable-read, read-only transaction. The connector rejects superuser, role/database-creation and bypass-RLS accounts, and rejects allowed tables on which the account has write privileges. Use a dedicated SELECT-only account. Statement and lock timeouts are three and one seconds respectively; the whole connector operation has an eight-second deadline. Raw database errors and connection strings never enter protocol error messages.

Discovery reports allowlisted tables, column names, PostgreSQL types, nullability and primary-key membership. Reads require a single UUID or signed integer primary key and supported built-in column types. Tables without that key can be discovered but are marked unreadable. Views, custom types, composite keys, remote DDL and writes are not supported yet.

Rows use primary-key paging, at most 100 rows per request. Non-null values are strings, including decimals, booleans and timestamps; null remains JSON null. Numeric values never pass through JavaScript binary numbers. Identifiers are quoted, and cursors/limits are parameters. Each cell is limited to 4,096 bytes and results to 512 KiB. Oversized values fail explicitly rather than silently truncating. Discovery is limited to 100 tables and 100 columns per table. Results include `primary_key` and a next cursor only when more rows exist. The server rejects nonadvancing rows or cursors and inconsistent row keys.

Each page has its own consistent transaction. Multiple requests do **not** form one consistent snapshot. Use the snapshot import workflow for consistent publication.

## Local development

Start the regular stack and bootstrap an owner if not already done, then:

```sh
npm run dev:agent
npm run dev:source -- discover
npm run dev:source -- read
```

This creates disposable development certificates under `.local/agents`, starts the optional Compose `agents` profile, enrolls **Development agent**, and registers **Development PostgreSQL** against the existing synthetic `inventory` fixture. Private CA material is not mounted into either process. The gateway only receives its server key/cert and public CA; the agent only receives its own identity, local source URL and public CA. IDs are written to `.local/agents/fixture.json`; tokens are not printed. The helper preserves existing identities and refuses silent replacement of a revoked/mismatched identity. Development leaf certificates last seven days; this is not a production certificate service.

```sh
docker compose --profile agents logs --tail 30 agent agent-gateway
npm run test:agents
npm run test:studio
npm run test:accounts:browser
```

The helper supplies the host UID/GID for private bind mounts. For later manual starts, set `ARCAVIN_LOCAL_UID`/`ARCAVIN_LOCAL_GID` to the identity owning those files. On a remote host, run the `arcavin-agent` binary/container with `ARCAVIN_AGENT_CONFIG` pointing to its JSON file, mount its files read-only, and give it explicit network reachability to the selected databases and manager gateway. No source credential belongs on the manager.

Example configuration (paths are inside the agent container):

```json
{
  "server_url": "https://manager.example.net:8443/",
  "ca_file": "/agent/ca.crt",
  "identity_file": "/agent/identity.pem",
  "enrollment_file": "/agent/enrollment.token",
  "sources": [{
    "name": "warehouse-source",
    "database_url_file": "/agent/postgres.url",
    "tables": [{"schema": "public", "table": "inventory"}]
  }]
}
```

`identity.pem` contains the client certificate/chain and private key. The PostgreSQL URL file may specify a locally mounted `sslrootcert`; its SSL mode is still forced to verify-full unless plaintext was explicitly enabled.

## HTTP administration

All paths below are relative to `/api/v1/workspaces/{workspace}` and require workspace management authority through a Studio session or bearer token. These routes return HTTP 200 on success; deletion/configuration responses contain JSON null.

| Route | Input/result |
|---|---|
| GET/POST `/agents` | List identities / register `{name, certificate_sha256}` and receive `{agent_id, token, expires_in_seconds}` |
| POST `/agents/{id}/rotate` | `{expected_version, certificate_sha256}`; receive a new enrollment token |
| DELETE `/agents/{id}` | Revoke and cancel work. Studio supplies the optional `expected_version` query parameter. |
| GET/POST `/sources` | List sources / register `{agent_id, name, local_name, connector}`; returns source UUID |
| PATCH `/sources/{id}` | `{expected_version, enabled}` with optional display `name`. The agent and local alias are fixed. |
| POST `/sources/{id}/requests` | `{request_id, operation}`; returns job ID/state |
| GET `/source-jobs/{id}` | Get pending/running/complete/expired/cancelled state and optional output |

Operations:

```json
{"operation":"discover"}
```

```json
{"operation":"read","table":{"schema":"public","table":"inventory"},"after":null,"limit":100}
```

Public DTOs are Rust-generated into OpenAPI/TypeScript. Internal transport DTOs are defined in `crates/agent-protocol`; all messages use `protocol_version: 2`. The mTLS-only endpoints are POST `/agent/v1/enroll`, `/agent/v1/poll` and `/agent/v1/complete`. Enrollment uses `{protocol_version,token}`; poll uses `{protocol_version}` and returns `{task}` or null task; completion uses `{protocol_version,id,lease_token,output}`. Transport routes are intentionally absent from the public listener.

## Validation and remaining boundaries

The isolated suite creates its own metadata database, source database, certificates and processes, then removes them. It verifies TLS trust/client identity failures, spoofed-header rejection, token binding/expiry/single-use, rotation/revocation, workspace policy, source isolation, stale lease/replay rejection, exact decimal/null/zero paging, malicious identifier quoting, unsupported schemas, size limits, reconnect and secret redaction. Plaintext source connectivity and verify-full rejection against a non-TLS fixture are tested; production PKI/network deployment is not certified by these tests.

No UI changes or cross-host physical deployment are claimed by this milestone. Processes run on an isolated Docker network in local verification; remote deployment instructions use the same outbound connection. Fine-grained source delegation, automatic certificate renewal, production rate limiting/metrics, direct server-owned credential storage, and remote writes remain later work.

Library references: [Rustls Tokio transport](https://docs.rs/tokio-rustls/latest/tokio_rustls/) and [Reqwest TLS/client configuration](https://docs.rs/reqwest/latest/reqwest/struct.ClientBuilder.html).

See [read-only catalog onboarding and acceptance](source-acceptance.md) for a scheduled SQLite reporting copy and linked mirrors.
