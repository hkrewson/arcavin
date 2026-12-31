# Inward synchronization — P1-07

Arcavin imports complete PostgreSQL, MySQL and SQLite snapshots through enrolled agents into managed mirror tables. Manual and scheduled runs share a durable ledger. Source fields are read only; locally added fields and formulas belong to Arcavin and survive refreshes. Studio displays publication status, source ownership and record provenance, and owners can request a new sync.

## Reviewed schema changes

Use [source schema review](studio-administration.md#review-an-existing-mirror) to add compatible columns, change display names or accept nullability changes. Arcavin retains source column identities, field IDs, record IDs, local notes and the configured schedule. Removing, reassigning or converting a mapped column is unsupported. Newly added or previously excluded fields are opt-in. The comparison uses the accepted mapping, so it cannot distinguish a newly created source column from a previously excluded one.

Applying a change locks the mirror and checks for active runs, stale versions, name collisions, incompatible metadata and unexpected changes to source-owned data. The transaction creates nullable fields, updates the accepted mapping and warehouse checksums, adds approved graph links and queues one full run for a mapping change. The full run publishes separately. New fields remain empty until a successful sync fills them. A failed run retains the new mapping and the previous published values. Subsequent runs use the configured sync method. Adding links alone requires no new publication.

### API workflow

Use the workspace API root below and an unrestricted owner with workspace management, table schema and table read scopes.

1. Read the table and `GET /tables/{id}/sync/schema` for its accepted schema, peers and existing source links.
2. Submit `POST /sources/{source}/requests` with a request UUID and operation `{"operation":"relationships","tables":[{"schema":"public","table":"inventory"}]}`. Supply the current table first and optionally the peer second. Poll `GET /source-jobs/{job}` to completion.
3. Within two minutes of starting inspection, submit `POST /tables/{id}/sync/schema` with a fresh `request_id`, the job ID in `discovery_id`, the mirror's `expected_version`, the table's `expected_table_version`, the complete `columns` mapping as pairs of source descriptor and destination name, optional `peer_id`, and the selected `relationships` array. Retry an uncertain response with the identical request and UUID. A conflict requires a fresh review.

## Related mirror publication

Owners can use the [development pairing API](mirror-pairs.md#p10-04--manual-full-refresh) to pause individual runs and publish two related standard mirrors together on demand or [on a shared interval](mirror-pairs.md#p10-06--shared-schedule). A manual refresh defaults to two full reads. Owners can also [use each mirror’s saved method](mirror-pairs.md#p10-05--incremental-refresh). Each source read retains its own capture time. Use the shared run ID to [cancel both members or check recovery](mirror-pairs.md#p10-07--cancellation-and-recovery).

[Multi-table import](studio-administration.md#import-related-tables) creates the mirror definitions, field mappings, graph occurrences, approved relationships and initial jobs in one transaction. Until paired, each table publishes independently under its own snapshot and size limits. One table may finish while another fails or still reflects an earlier source state. Retry the failed table from Synchronization.

Source relationships are read-only. Arcavin matches the mapped field values of present records in the latest published copies. A changed foreign key redirects the link after publication. A missing endpoint has no active match, even when its local notes are retained. Access to both tables and participating fields is required. The reviewed mapping stays fixed. Later source constraint changes do not rewrite the graph.

## Incremental sync and scheduling · P2-09

See [Studio progress and recovery](studio-sync-progress.md) to request a larger run, follow received rows, cancel an active run or retry a failure.

See [saved schedule options](schedule-options.md) for the migration 49 API, compatibility rules and large schedule permissions. With operator permission, Phase 9 supports [scheduled large full snapshots](schedule-options.md#p9-04--scheduled-full-snapshots) and [scheduled incremental refreshes](schedule-options.md#p9-05--scheduled-incremental-refreshes).

Choose **Incremental** or **Full snapshot** during import or under **Sync settings and run history** on a mirror. New Studio imports default to incremental. Existing mirrors and API creates without `incremental` use full snapshots. Omitting the flag on a settings update preserves the current mode. Upgrade the server, gateway and agent together before enabling incremental runs.

[Studio schedule and run history](evidence/p2-09/sync.png)

For a larger published mirror, use an [opt-in incremental transfer](incremental-transfers.md) to exchange the checkpoint and results in bounded messages.

### What moves

The agent scans one complete, consistent table on every run. An incremental request includes SHA-256 fingerprints for the previously present rows, keyed by stable record ID. Each fingerprint covers the ordered source column names and exact wire values, including nulls and the primary key. The agent returns new and changed rows plus the IDs of unchanged rows. The server checks those IDs against the checkpoint, rejects duplicates and overlap, then stages the changed values. Only successful publication advances the checkpoint. A failed or cancelled run leaves the previous checkpoint intact.

The first run after migration 18 establishes wire fingerprints. Full runs continue to transfer all rows. Both methods update presence and observation times, preserve local fields and skip rewriting identical records once fingerprints exist. Returning records count as updates. A missing key becomes absent only after a complete extraction. The existing snapshot size and time limits apply before filtering. This approach saves row transfers and warehouse writes on suitable datasets. Small rows may cost more to fingerprint than to send. There is no transaction-log reader or timestamp requirement.

### Schedule behavior

Use [Studio schedule controls](schedule-options.md#p9-08--studio-schedule-controls) to preview readiness, select standard or large transfers and pause or resume sync. Choose manual, every 15 minutes, hourly, daily or a custom interval of 1–1,440 minutes. Daily means every 24 hours from configuration. Studio shows the next run in local time. Manual runs leave the schedule in place. The scheduler advances to the next future slot, combining missed slots into one run. It also skips slots that elapsed while a scheduled run was active. See [cadence and concurrency](schedule-options.md#p9-06--cadence-and-concurrency) for waiting times and competing requests. An active run prevents overlapping work. History shows the trigger, method, source total and counts of new, updated, unchanged and newly absent records. Runs predating migration 18 have no change counts.

### Durable schedules and reporting file age · P2.75-10

[Studio health dashboard with a stale reporting file](evidence/p2.75-10/health.png)

Saving an enabled interval with a Studio session creates a revocable owner grant for that mirror. It has no sign-in secret. Sign-out, idle timeout and session expiry leave the grant intact. Changing settings replaces the grant. Selecting **Manual** or disabling the mirror revokes it. The owner must retain access. Revoking the grant or resetting the account stops future runs. Save settings as an authorized owner to restore scheduling.

API bearer schedules remain tied to the supplied token. Manual runs, retries and the first immediate import still require their initiating credential through publication.

Apply migration 24 with workers stopped and runs drained. Upgrade the API, worker and gateway together before enabling the new agent option. The migration converts enabled interval schedules saved by currently valid, unrestricted owner sessions. It leaves expired, idle and revoked sessions unchanged. Review **Synchronization** for unavailable schedules after upgrade. Re-save those you want to resume.

For an automatically registered SQLite reporting copy, set `ARCAVIN_SOURCE_BOOKS_MAX_AGE_MINUTES=35` in the agent environment, substituting your source alias. Recreate the agent. A 35-minute limit allows two missed quarter-hour refreshes plus five minutes. The agent sends the configured limit (1–10,080 minutes) and file modification time on each poll, without a path or file contents. Changing this setting preserves the connection identity.

The health API exposes `schedule_authorization` (none, durable, token, session or unavailable), `max_age_minutes`, `file_modified_at` and `source_freshness`. Server time determines whether the file is fresh or stale. A timestamp over a minute ahead reports clock_skew. Missing timestamps or lost contact report unknown. Other sources report unmonitored. Warnings leave sync running. Check the exporter separately from publication and agent contact. File age measures report generation only and cannot prove that upstream records are current. Use this check for regularly replaced snapshots, since a live database may stay unchanged during normal operation.

### Handling a conflict

A separate warehouse fingerprint protects source-owned fields. Migration 18 initializes it from existing managed values. Display labels, field order, annotations and formula fields do not participate. Before publishing, the worker locks the records and checks the warehouse against the last publication. A missing, unexpected or divergent warehouse record fails the run with `warehouse_conflict`. History includes the first conflicting record ID. The check does not undo out-of-band edits.

Schema or definition conflicts and warehouse conflicts pause scheduled runs. Compare the affected source mapping or record against a trusted copy. Correct the underlying problem, then choose **Sync now**. A successful run resumes the configured interval. For an intentional incompatible schema change, import a separate mirror and review its data before retiring the original. No automatic overwrite or outbound write is performed.

## Try the fixture

```sh
docker compose up --build -d --wait
npm run dev:agent
npm run dev:sync
```

Use the existing owner token in Studio and select **Inventory mirror**. `dev:sync` creates this table once and requests a complete refresh. It reads only the synthetic inventory fixture. Studio also supports connection and mirror creation in Sources.

The worker and agent must both run. Existing identities are preserved when `dev:agent` recreates containers. Agent protocol envelopes are now version **2**; upgrade server/gateway and agents together. The transport URL remains `/agent/v1/*`. A version-1 agent fails closed rather than silently misinterpreting snapshot operations.

## Consistency and ownership

The agent opens a PostgreSQL `REPEATABLE READ, READ ONLY` transaction, reads the source schema and all records in that transaction, and returns its snapshot marker and capture time. There are no independently committed pages to stitch together. The connector requires its locally configured allowlist and a read-only database role.

A run progresses through `queued → extracting → staged → published`. Each phase commits separately. Private staging is invisible to record readers. Publication is one managed-database transaction containing typed field creation on the first run, source-value upserts, presence changes, the published-run pointer, ledger completion, audit/outbox events and formula invalidation. PostgreSQL rolls back all of these if any part fails. A worker process can exit between phases without losing accepted work. Publication has no network calls.

PostgreSQL UUID keys become managed record IDs directly. Signed integer keys map to stable record IDs while retaining their exact source value. Each field keeps a stable field UUID and an immutable `source_column` mapping; changing a display label does not change that mapping. All interpolated managed SQL identifiers derive from UUIDs, never source labels. Source-owned fields reject manual writes. Mirrors reject manual record creation and deletion. Local fields and formulas remain editable through normal permissions.

Rows missing from a **complete published** snapshot are marked absent, retaining their last source values, local annotations and last-seen run/time. Returning keys restore presence and preserve those annotations. Absent rows remain visible and participate in formulas; filter semantics for relationships/interfaces are a later milestone. Interrupted, rejected or expired extractions never mark rows absent.

Changed records and presence transitions advance revisions. Unchanged rows retain their revisions once the checkpoint is initialized. Formula recalculation uses the existing durable worker, and authenticated live checks refresh open grids while preserving drafts.

## Limits and mapping

- One table per mirror. PostgreSQL accepts a single native UUID or signed integer primary key. [MySQL and SQLite](connectors.md) use an integer primary key. Composite keys and other key types are deferred.
- Standard imports accept **1,000 rows** and a **512 KiB serialized result**. Opt-in full and incremental transfers for [PostgreSQL](postgres-snapshots.md) and [MySQL or SQLite](mysql-sqlite-snapshots.md) accept up to **10,002 rows and 10,000,000 encoded row bytes**. Both paths allow **100 fields total** including local fields and **4 KiB per source cell**. Exceeding a limit fails the run without partial publication.
- Integer/numeric values map to exact managed decimal strings (20 integer and 18 fractional digits). Out-of-range, non-finite or unsupported values fail rather than round. UUID and boolean map to native managed kinds. Other supported connector types, including floating point, dates and JSON, retain their PostgreSQL text representation as text fields.
- Null remains null. The snapshot must match the accepted projection, including column order and nullability. Incompatible drift fails the run. A local label collision on first import also fails safely.
- Capture uses the connector's eight-second overall timeout, three-second statement and one-second lock limits. Standard agent jobs expire after two minutes and standard runs after five. The opt-in transfer has a two-minute run deadline. Storage failures can retry until expiry. After expiry the previous publication remains intact; a new manual/scheduled run starts a fresh extraction.
- Retained absent rows and ledger/audit history accumulate. Automated retention is deferred. This bounded alpha implementation is not a large-warehouse throughput claim.
- No log-based capture, automatic deletion, outbound synchronization or remote writes.

## Authorization and concurrency

Mirror creation/configuration and run history require an unrestricted owner token with workspace management, table schema and table read scopes. The worker rechecks the initiating credential or mirror grant at each phase, including publication. Expiry, revocation, lost ownership, source disablement, agent rotation/revocation and definition version changes prevent stale publication.

One active run per mirror is enforced by a partial unique index. Request UUID receipts deduplicate retries; reusing a UUID with different inputs conflicts. Multiple workers serialize on the mirror row, reload the run state and commit one phase at a time. Lock order is identity, agent, source, mirror, catalog, records, then calculation state. No process-local lease is needed for a phase held entirely inside a bounded database transaction.

Disabling or reconfiguring a mirror cancels active runs and removes their staging. Already dispatched **read-only** agent extraction may finish, but its result cannot publish. Retrying the configuration request is idempotent. Schedule timing follows the configured interval.

## API

All paths below are under `/api/v1/workspaces/{workspace}`. See generated OpenAPI for request and response schemas.

| Method/path | Purpose |
|---|---|
| `POST /mirrors` | Create an empty mirror with source ID, source table reference, name, optional interval and request UUID |
| `GET /sync/health` | Workspace mirror, source, agent and latest run summaries |
| `POST /tables/{id}/sync` | Queue a manual run with a request UUID and optional transfer and retry details |
| `POST /tables/{id}/sync/cancel` | Cancel the specified active run with its run ID and a request UUID |
| `PATCH /tables/{id}/sync` | Change enabled, interval_minutes or incremental with expected configuration version and request UUID |
| `GET /tables/{id}/sync/runs` | Most recent 100 runs, counts, state and sanitized failure category |
| `GET /tables/{id}` | Existing table response now includes mirror freshness/configuration and field ownership |
| `GET /tables/{id}/records` | Existing record response now includes source presence and last-seen provenance |

### Health and recovery · P2.75-08

See [health, freshness and repair](schedule-options.md#p9-09--health-freshness-and-repair) for blocked schedules, missed intervals and recovery actions with migration 50. The workspace health endpoint uses server time for overdue schedules, expired active runs and agent contact. It returns one summary per mirror with the last publication and latest attempt. It reads metadata without issuing source queries. A recent agent poll alone cannot confirm database connectivity. Health summaries require an unrestricted owner with workspace management and table read scopes. Detailed runs and retry requests also require table schema scope.

To retry, send a new request UUID and a `retry` object with `run_id` set to the latest failed attempt, `expected_version` set to the current mirror version and `full_snapshot` set to a boolean. The server checks the failure and version while holding the mirror lock. A stale request returns a conflict. For an uncertain response reuse the exact request body and UUID. A successful request returns a new queued run. The original failure remains in history and the audit event names both attempts. The worker still checks identity, schema and warehouse fingerprints. Success clears the prior error and resumes a paused interval. The health fields for schedule access and reporting file age require migration 24.

| Failure | What to check |
| --- | --- |
| `source_denied`, `source_unavailable` | Source access, agent allowlist, connection and database availability |
| `agent_timeout`, `query_timeout`, `run_expired` | Agent polling, database locks and worker availability respectively |
| `result_too_large`, `snapshot_rejected` | Snapshot limits, data types and value bounds |
| `unsupported_schema`, `definition_or_schema_changed` | Source configuration, keys and mapped columns. Scheduling pauses. |
| `warehouse_conflict` | First conflicting record and trusted warehouse values. Scheduling pauses. |
| `authorization_changed`, `schedule_authorization_unavailable` | Current privileges and saved scheduling authorization |
| `schedule_transfer_disabled` | Check the large schedule and connector settings on the API and worker. |
| `agent_rotated`, `agent_revoked` | See [scheduled transfer recovery](schedule-options.md#p9-07--failure-cancellation-and-recovery) for agent enrollment and cancellation. |
| `schedule_baseline_required` | Review the source and accepted schema, then publish a large full snapshot. |
| `schedule_agent_unavailable` | Check the latest agent poll, transfer version and connector support. |

Older attempts retain their original failure codes. The run ledger excludes credentials and raw connector errors.

## Verification

`npm run test:sync` uses disposable metadata/source databases and real mTLS agent transport. `npm run test:sync:browser` also verifies real Studio source protections, local editing and desktop/mobile accessibility. The worker's `--sync-once` mode advances one durable step and exits; the suite uses separate processes to verify staged restart behavior. Evidence lives under `docs/evidence/p1-07/`.

## Import configuration

New Studio mirrors store an ordered list of selected source columns and initial field names. The agent applies the same selection to full and incremental runs. Older mirrors use the complete source schema until a mapping edit pins an explicit selection. See [column selection and mapping](agents.md#p275-05--choose-columns-and-map-fields).
