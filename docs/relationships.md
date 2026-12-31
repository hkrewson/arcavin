# Relationships, occurrences and platform links — P1-08

P1-08 supplies the persistent relationship model and checked commands. P1-09 adds live Studio graph authoring and related-record panels using those same contracts. Authoring and traversal are also available through HTTP, typed client helpers, and a local demo command. See [Studio workflows](studio-workflows.md).

## Managing connections

Use `GET /relationships/graph?impact=<id>` to request the current link count for a local relationship. Removal requires the exact name, expected version, complete related field ID list and matching link count. Dependent configurations can block removal. Disconnecting removes related fields and platform links or releases the native constraint and its supporting index. Stored UUIDs and records remain. Review any saved views, formulas, reports and interfaces before removing fields.

## Supported model

- An **occurrence** names a table in a context and saves its layout coordinates. Its table identity is immutable; rename/move uses an expected version. Two occurrences of the same table share all records, permitting self-references without copies.
- A **relationship** has immutable parent/child occurrences, table IDs, enforcement kind and key mapping. The initial supported cardinality is one-to-many, with the parent's intrinsic unique record UUID as the key. A child has at most one parent within that relationship. Different relationships can give that child different contextual roles.
- A **native relationship** binds an existing local UUID child field to the parent record ID using a real PostgreSQL foreign key. Both tables must be ordinary managed tables in the same Arcavin database. Null child references are allowed; non-null orphans are rejected. Parent uniqueness comes from its database primary key, never a sample. Duplicate child references are valid for one-to-many.
- A **platform relationship** stores links in Arcavin metadata without adding a source field or remote constraint. Both endpoints can be managed tables or imported mirrors, including mirrors originating on different hosts. Its unique child association enforces one parent per relationship. There is no claim of a cross-host SQL foreign key.

Owners with unrestricted workspace access can rename a local relationship, edit its description or remove it. Its endpoints and storage method stay fixed. Occurrences can be renamed and moved. Removing a relationship leaves its occurrences available for reuse. Many-to-many junction authoring, one-to-one constraints, composite/custom parent keys, query predicates, external foreign-key discovery and relationship filters are deferred. See [related fields](related-fields.md) for linked records, lookups, rollups and counts. Editing increments the relationship version. Source-managed definitions stay read only.

## Review and apply

`POST /relationships/review` returns the native orphan/null counts, current table versions, cardinality, parent key and delete behavior. Applying a definition requires those expected table versions. Apply rechecks all data under catalog locks, adds the database constraint and child-field index, updates the child table version, and writes audit/outbox/receipt records in one transaction. A concurrent stale request conflicts. A failed migration or event write leaves neither the relationship metadata nor its constraint behind.

The parent key is always the database-enforced unique record ID. Native child fields must be UUID, local and not already bound to another native relationship. Each workspace is capped at 1,000 occurrences and 1,000 relationships; coordinates are bounded to ±100,000. Constraint validation uses the existing five-second command statement timeout and may briefly block writes. Large-table online migration is not claimed by this alpha implementation.

Native constraints use `ON DELETE RESTRICT` and `ON UPDATE RESTRICT`, never cascades. Platform-linked records cannot be manually deleted until their links are explicitly removed. Link creation and deletion lock endpoint records in stable order; record deletion acquires its record lock before checking platform references, preventing a concurrent successful link from becoming orphaned. Runtime database users are trusted service identities; this platform invariant is enforced by application commands, not a dynamic cross-table SQL foreign key.

## Related records and contextual creation

Traversal explicitly selects children or parent, checks read permission on both endpoint tables, and returns normal record values, formula results and source provenance. It is one hop only, with UUID cursor pagination (default 100, maximum 200). It does not guess a path or recursively follow schema cycles.

Creating a related child checks permission to read the parent and write the child for native relationships. The server fills the native child field with the chosen parent ID; a caller-supplied conflicting value is rejected. A platform contextual creation requires write permission at both ends and creates the new managed record plus link atomically. All paths share the existing typed-value validator, formula calculation, audit/outbox and request-UUID retry receipts. Mirrors cannot receive manually created children.

An existing mirrored record becoming absent does **not** remove a platform link. Traversal returns the retained record with `source.present=false` and its last-seen provenance. New links and contextual creation from an absent parent are rejected; unlinking an existing absent association is allowed. Successful retry of an already completed request can still return its original receipt, as with ordinary record commands.

## Permissions

Occurrence authoring requires schema permission on its table; relationship review/apply requires schema and read permission on both tables. Graph reads include only readable occurrences and relationships with **both** endpoints visible. Platform links and unlinks require read/write permission on both endpoint tables, including mirrors; they never make source-owned fields writable. Token table ceilings apply independently of workspace role. Mutations reload and lock the current identity before authorization. No relationship grants access to another table.

## API and demo

All paths are relative to `/api/v1/workspaces/{workspace}`. OpenAPI contains the complete schemas.

| Method/path | Purpose |
|---|---|
| `GET /relationships/graph` | Authorized occurrences and relationship definitions |
| `POST /occurrences` | Create a named occurrence with layout |
| `PATCH /occurrences/{id}` | Versioned rename/move |
| `POST /relationships/plan` | Check a proposed table connection without persisting occurrences |
| `POST /relationships/connect` | Resolve occurrences and create a relationship with up to two related fields atomically |
| `POST /relationships/manage` | Edit or remove a local relationship at its expected version |
| `POST /relationships/review` | Check a proposed definition and existing references |
| `POST /relationships` | Apply a checked definition with expected table versions |
| `POST /relationships/{id}/candidates` | Search eligible endpoints by visible value or ID |
| `POST /relationships/{id}/links/batch` | Add or remove 1–100 children for one parent atomically |
| `POST /relationships/{id}/links` | Link existing platform records |
| `DELETE /relationships/{id}/links` | Explicitly unlink the specified pair |
| `POST /relationships/{id}/records` | Create a child in the selected parent context |
| `POST /relationships/{id}/query` | Read one hop with direction and cursor; this endpoint does not mutate data |

After upgrading/migrating the local stack, run `npm run dev:relationships`. It creates/verifies two clearly named demo tables, a native relationship, and a HomeLab → Arcavin parent/child pair. Re-running preserves those identities. Open Relationships in Studio to inspect the occurrences and relationship, or open either table and explore a record’s related-record panel.

`npm run test:relationships` uses disposable databases and real mTLS mirror import, tests native/platform associations and permissions, then removes the fixtures. Evidence is written to `docs/evidence/p1-08/integration.json`.

## Editing links in the drawer

Native edits require parent read access and child write access including the reference field. Platform edits require write access to both tables. Source-managed associations cannot be changed. Absent mirror records cannot gain new links.

Candidate requests take `record_id`, `direction` (children or parent), `query` (up to 120 characters) and optional `after`. Each call scans up to 100 records. Follow `next_cursor` even on empty pages. Each match includes its ID, revision, label and an optional matching excerpt.

Send `request_id`, `parent`, `children` and `linked` to the batch endpoint. Each endpoint uses `id` and `expected_revision`. The server rechecks access and association state. A stale endpoint or competing parent rolls back the full request. Retry uncertain deliveries with the same request ID and body. Native edits share one history entry. Platform changes are audited and reversed through explicit link edits.
