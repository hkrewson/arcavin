# Outbound field mappings

P4-05 stores a versioned plan for one warehouse table and one PostgreSQL destination. Saving validates warehouse data. It never sends warehouse rows to the agent or changes the destination.

## Map a table

1. Open **Sources → Destinations** and approve the needed operations on a [verified destination](destinations.md).
2. Choose **Field mapping** and select a warehouse table. Choose inserts, updates or both within the saved permissions.
3. Map the destination primary key to a stable warehouse field. For a UUID or text key, **Record ID** uses the internal warehouse UUID. Use it only when destination records use that same identity.
4. Map the remaining columns and choose their owners and null behavior. Leave columns under destination control when another process maintains them.
5. Choose **Validate and save**. A successful save shows the version and number of warehouse rows checked. Reopen the mapping after a schema or permission change. Review and save again to bind it to the new versions.
6. Choose **Release mapping** and confirm to relinquish the reservation. This preserves prior revisions and changes no records. Revoking destination permissions is separate.

[Studio example with synthetic data](evidence/p4-05/mapping.png)

| Ownership | Insert | Update |
| --- | --- | --- |
| Match key | Supply the identity | Match only, never replace |
| Destination managed | Omit | Leave untouched |
| Insert only | Supply a value | Leave untouched |
| Warehouse owned | Supply when inserts are selected | Supply a value |

**Reject null** blocks a save if any checked row has a null in that field. **Set null** requires a nullable destination. **Keep existing** is available on warehouse-owned fields. A null skips the update and omits the field on insert, which requires a default or a nullable column for an insert plan.

## Conversion and scope

The agent reports column names, supported PostgreSQL types, key membership, nullability, generated status and the presence of a default. It omits expressions and sample data. Identity and generated columns cannot be assigned.

| Warehouse value | PostgreSQL targets |
| --- | --- |
| Text or single selection | text |
| UUID | uuid or text |
| Checkbox | bool or text |
| Date | date or ISO date text |
| Decimal, currency, percentage or rating | unconstrained numeric, int2, int4, int8 or text |

Integer conversion requires a whole value within the target range. Validation runs in PostgreSQL without JavaScript numeric coercion. Conversion from arbitrary text to typed values, constrained numeric targets, computed fields, collections and attachments are outside this milestone.

The destination must have a single non-generated UUID, text or integer primary key. Numeric fields cannot supply text keys. Null or duplicate converted keys block saving. For a mirror, only present records participate. Validation checks the current warehouse snapshot. Destination rows, collation differences, constraints, defaults and concurrent changes require additional checks before execution.

A table can advertise up to 100 columns. Map between 2 and 64 columns including the key. An insert plan must provide every non-generated, non-nullable column without a default. Updates require at least one warehouse-owned column.

## Versioning and ownership

Migration 31 records revisions and enforces one active mapping per declared target in the workspace. The target identity uses the lowercase host, port, database, schema and table. Two aliases with different login names on the same endpoint share this reservation. Different DNS names for one physical database can still look like different targets. Choose one canonical endpoint.

The owner-only route `/api/v1/workspaces/{workspace}/destinations/{id}/mapping` supports GET and POST. POST includes a request UUID, expected mapping version, removal flag and definition. Definitions bind the destination permission version, warehouse table ID and version, operation flags and column rules. Rules use stable field IDs, destination column names and target types. Stale versions or competing ownership return HTTP 409. Missing permission returns HTTP 403. Invalid mappings and incompatible current values return HTTP 400.

Upgrade the server and gateway before the agent. Older advertisements lack mapping metadata. Newly advertised schemas or later schema changes clear destination grants and require owner review. Existing mappings remain reserved until replaced or released. Validation is a point-in-time check, and [dry runs](publish-previews.md) recheck permissions, revisions and values.

Run `npm run test:connectors` against a rebuilt development image and `npm run test:responsive -- --grep 'outbound mapping'`. Fixtures cover exact integer bounds, nulls, duplicate keys, generated columns, competing aliases, replay, stale revisions, release and unchanged destination rows.
