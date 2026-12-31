# API contract v1

Rust DTOs and Utoipa route metadata are the source of truth. Generated OpenAPI and TypeScript are committed together and checked for drift by Rust tests and `npm run api:check`.

| Endpoint | Behavior |
|---|---|
| `GET /health/live` | 200 if the process is responding; independent of database health |
| `GET /health/ready` | 200 when the metadata migration versions/checksums match; otherwise 503 with a retryable error |
| `GET /api/v1/system` | 200 with product/version/API version, actual storage status and implemented managed tables, record CRUD, formulas, scoped variables, durable calculation, live-update, agent and PostgreSQL source capabilities |
| `GET /api/v1/openapi.json` | Generated API discovery document |

Readiness checks have a two-second overall database-probe deadline. Readiness verifies the migration ledger against the embedded migrations. It does not exhaustively validate every runtime grant or detect out-of-band DDL that leaves the ledger unchanged. A database outage leaves process liveness healthy and system metadata available with `storage: "unavailable"`.

Errors use a consistent envelope:

```json
{
  "error": {
    "code": "dependency_unavailable",
    "message": "Managed storage is unavailable. Retry when the database is ready.",
    "retryable": true
  }
}
```

Unknown routes return 404 / `not_found`; unsupported methods return 405 / `method_not_allowed`. Messages do not expose connection strings or raw database errors. Protected metadata operations additionally return 400 / `invalid_input`, 401 / `unauthenticated`, 403 / `forbidden`, and 409 / `conflict`. All metadata replies are non-cacheable and use the same sanitized error envelope. See [identity and policy](identity-policy.md) for routes, token scopes and transaction conventions.

The generated TypeScript client types are not runtime validation. The client independently checks system, identity and workspace responses before displaying connection success. Network failures, malformed payloads and unavailable storage are distinct UI states. System requests time out after five seconds and are cancelled on unmount or replacement.

Version policy: keep wire keys and error codes stable within `/api/v1`; additions must preserve existing clients. Breaking changes require an explicit versioning/migration decision. Shared domain rules remain in Rust rather than being independently implemented in UI or MCP adapters. Current packages are private and nothing is published to a registry.

P1-03 adds authenticated managed table/field and record routes, UUID retry IDs and revision preconditions. See [managed data contracts](managed-data.md) for decimal string semantics, partial updates, pagination and replay behavior. System capabilities describe supported features, not permissions granted to a caller.

P1-05 adds an authorized table calculation-status route with durable generations and pending/calculating/retrying/current state. See [background processing](background-processing.md). Clients must not infer authorization from a generation or reuse status across sessions.

P1-06 adds workspace-management agent/source/read-job endpoints. Internal certificate-authenticated transport is versioned separately and is not mounted on the user API listener. See [agent contracts](agents.md).

See the [theme and appearance API](appearance-api.md) for versioned preferences, publication rules and history.

## Private interface drafts

The collection is `/api/v1/workspaces/{workspace}/views/{view}/interfaces`. Every operation requires current workspace and saved-view read access. Draft ownership follows the authenticated principal, including for workspace owners. Read access to a view permits personal layout changes without granting record writes.

| Method | Path relative to collection | Result |
|---|---|---|
| GET | Collection | Current versions for this user and view, newest saves first |
| POST | Collection | Create or append and return the draft ID and version |
| GET | `/{draft}?before=26` | Up to 25 immutable versions in descending order, excluding the cursor. Omit the cursor for the newest page. |

Send a UUID `request_id`, a trimmed name of 1–120 characters, `expected_version` and a `layout` with mode `cards` or `list`, a title field UUID and an ordered array of detail field UUIDs. References must be distinct and visible. Use version zero and omit `id` to create. For an update include the draft ID and current positive version. Retry an uncertain result with the same request and ID. A reused ID with a different payload, stale version, duplicate name or exhausted capacity returns 409. Names are unique ignoring case within each account and view, with up to 100 drafts per pair.

Migration 20 stores draft heads and append-only versions under metadata. The head change, snapshot, audit, outbox and retry receipt commit together. If a referenced field becomes inaccessible, reads return a null layout for that version. Records and credentials are excluded from these definitions. History includes prior names and save times. Removing a source view cascades to its drafts and versions.

### Interface page layout

Optional `layout.visual` selects the primary collection instead of the existing Cards or List mode. Omit it for legacy layouts. Each field reference is a UUID in the visible saved-view projection.

| `kind` | Properties |
| --- | --- |
| `board` | `lane` is a single-select or checkbox field |
| `calendar` | `date` is a date field |
| `timeline` | `start` is a date field, optional `finish` is a different date field |
| `gallery` | Optional `cover` is an attachment field |

The API validates field types and visibility for saves, version reads and publication. Record reads use the saved-view GET endpoint with the chosen board or period parameters. Publication and source permissions are independent. The visual configuration does not grant record actions. Selection, zoom, dates under inspection and pagination remain local to Studio.

An optional `layout.page` places the selected record's details at `left`, `right` or `below` using the `position` property. Its `sections` array contains 1–16 ordered objects. Each section has a `heading` of up to 80 characters, `columns` of 1 or 2 and an ordered `fields` array of visible UUIDs. A field can appear once in the detail panel and also in the record collection. The server validates all references against the current projection during saves and history reads. Layouts without a page keep their original collection display.

The optional `layout.page.collections` array holds up to eight unique pairs of `relationship_id` (UUID) and `children` (boolean). True starts at the parent and lists children. False starts at the child and follows its parent. Each path must start at the view’s table and remain visible in the caller’s relationship graph. A native child field on that table must also be visible in the view. Inaccessible paths make the version layout null on read.

Studio uses `POST /relationships/{id}/query` relative to the workspace for each selected record and direction. The server checks access at both ends of each step. Selected IDs, temporary filters, cursors, additional exploration steps and returned data stay out of draft versions.

Migration 20 already stores layouts as JSON. Upgrade the API and Studio together before saving pages. Older servers reject the extra property and cannot decode versions containing it.

## Interface publications

Paths below are relative to `/api/v1/workspaces/{workspace}/views/{view}`.

| Request | Result |
|---|---|
| GET `/published` | Currently accessible published versions for the caller. The version name and layout come from the released snapshot. The time is the latest release action. |
| GET `/interfaces/{draft}/publication` | Author's management state with the latest draft version, selectable people and groups, current selections and newest-first release history. |
| POST `/interfaces/{draft}/publication` | Atomic change returning the new release revision and live version, or a null version on withdrawal. |

Send a fresh UUID in `request_id`, the newest history revision in `expected_revision` (zero initially), and a `change` object. Use `action: "publish"` with the latest saved `version` plus `people` and `groups` UUID arrays. Use `audience` with both arrays to replace recipients, `rollback` with a previously published version to change the live pointer, or `unpublish` alone to clear distribution. The combined selection must contain 1–500 distinct, eligible workspace recipients when publishing or replacing the audience.

Management requires full owner scopes and authorship. The release revision is independent of the draft version. On HTTP 409 reload the state before editing. Retry an uncertain submission with its original body and UUID. Release history stores the action and version reference. Audience selection is current state only. Rollback never restores historical membership. Changes, audit events, outbox entries and retry receipts commit together.

Migration 25 adds release and audience tables. The signed-in reader endpoint resolves group membership and checks the current field projection, summaries and graph paths before returning a layout. A denied layout is omitted. Source access failures may deny the entire request. No publishing endpoint supplies records or bypasses the normal data APIs.

## Automation rules and runs

Under `/api/v1/workspaces/{workspace}`, these endpoints require an unrestricted owner with all workspace and table scopes. Migration 26 is required.

| Route | GET | POST |
|---|---|---|
| `/automations` | Definitions, versions, credential kinds, next due times and latest run states | Save a definition. Send `expected_version: 0` for creation. Include the rule ID and current version for edits. |
| `/automations/{automation}/runs` | Latest 100 runs, newest first | Queue a manual count for an enabled manual or interval rule at `expected_version`. |

Both commands require a fresh UUID in `request_id`. Reuse it with the same payload after an uncertain response. The receipt contains the rule ID for saves or the run ID for starts and the associated rule version. Reload on conflict.

Definitions contain `name`, `table_id`, `enabled`, `conditions` and `trigger`. Use `created`, `updated`, `deleted`, `manual` or `interval`. Only interval rules take `interval_minutes` (1–43,200). Conditions follow saved-view field, operator and string value semantics. Delete triggers require an empty list. Mirrors accept manual and interval rules only.

Run states are `queued`, `matched`, `skipped`, `failed` and `cancelled`. History contains counts and diagnostic codes without record contents. See [Automations](phase-3.md#p3-08--automations) for authority, schedule, replay and restore behavior.

## Webhook actions

Migration 27 adds an optional `webhook` property to the automation definition. Omit it or supply null for log-only evaluation. Save the full definition on every edit, including pause and resume. The object takes these fields.

```json
{
  "destination": "budget-review",
  "secret_ref": "budget-key",
  "max_attempts": 3
}
```

Both aliases must match `^[a-z][a-z0-9-]{0,47}$`. Attempts range from 1 to 5. The API validates the shape. Only the dispatcher resolves a workspace route and signing key. The API never needs a receiver URL or key.

Run history adds `delivery` (null, pending, sending, retry, delivered, failed or cancelled), `attempts`, `destination`, `delivery_reason`, `http_status`, `due_at` and `delivery_at`. While sending, the due time marks lease expiry. During retry it marks the next eligible attempt. History retains the latest delivery outcome per run. The [dispatcher guide](webhooks.md) describes the signed POST format and recovery semantics.

## JavaScript actions

Migration 28 adds the optional `script` property on an automation definition. A script and webhook are mutually exclusive. Record deletion is unsupported. Only unrestricted owners may submit or inspect scripts.

```json
{
  "script": {
    "source": "return String(ctx.records.length);",
    "read_fields": [],
    "write_fields": [],
    "dry_run": true
  }
}
```

Supply distinct field UUIDs. Every write field must also appear in the read list. Send the complete definition on edits. The existing run endpoint queues manual and interval executions. Changes to the definition cancel queued runs. Successful runs add `script_message`, `script_updates` and `script_dry_run` to history. The update count is the proposed count in preview mode. Failures use the existing `reason` field. See [script scope and limits](scripts.md).

## Linked dashboard filters

`POST /api/v1/workspaces/{workspace}/views/{view}` reads the same page as GET with additional restrictions. Use the same query parameters for paging, visual layouts or drill-through. Send a JSON array such as `[{"field":"11111111-1111-4111-8111-111111111111","value":"Planning"}]` in the body. For the view's `POST /dashboard` and `POST /summaries` routes, include this array as `filters` alongside the existing request properties.

Up to six distinct visible, scalar fields can participate. All restrictions must match. Numeric values use exact decimal equality. Other categories match their stored text representation, including lowercase `true` and `false` for checkboxes. A null or omitted value matches a missing value. An empty string matches empty text. Hidden or inaccessible fields return 403. Duplicate fields, invalid decimals and excess filters return 400. Start pagination again when changing filters. These reads leave the saved definition and record creation defaults unchanged.

## Published dashboard queries and export

Published GET and POST view reads include both `publication` (draft UUID) and `publication_version` (layout version) in the query string. The `/dashboard` and `/summaries` request bodies use `publication: {id, version}`. The server checks current principal and group membership, publisher eligibility, referenced fields, relationships and the current release. An inaccessible publication returns 403. A version or configuration mismatch returns 409. Personal queries omit the reference and require their own view and field permissions.

`POST /api/v1/workspaces/{workspace}/views/{view}/dashboard/export` accepts `dashboard` (the chart query, including `expected_version`, optional publication, filters and panels) and `blocks` (summary definitions). Supply at least one chart or summary. Published requests must match both saved lists. The response contains `charts`, `summaries` and `freshness` from one repeatable-read transaction. Studio converts this result to CSV. View pages also include base-table freshness with check, capture and publication times, mirror status and pause state. No source credentials or error details are included.
