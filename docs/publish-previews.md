# Outbound dry runs

In **Sources → Destinations → Field mapping**, save a [mapping](publish-mappings.md), then choose **Preview changes**. The agent compares existing PostgreSQL values with converted warehouse values. Filter by outcome and expand a key to see its changes. **Run again** requests a new comparison and replaces the previous one for everyone using that destination.

[Studio preview with synthetic values](evidence/p4-06/plan.png)

| Outcome | Meaning |
| --- | --- |
| Insert | The key is absent and inserts are allowed. Omitted values can receive database defaults. |
| Update | An existing key has changes in warehouse-owned columns. Insert-only columns are left alone. |
| Skip | The key exists and there is nothing to change under the mapping. |
| Conflict | An update-only mapping lacks a target row, or an insert-only mapping would collide with a different existing row. Check the key and ownership before deciding how to proceed. |

Quoted text distinguishes empty strings and literal values from SQL NULL. Preserve omits a null warehouse value. Clear proposes NULL. Reject stops the run on a missing value. Destination-only rows are outside the plan. No deletes are inferred.

## Snapshot and access

Use migration 32 and update the gateway, server, worker and agent before trying a comparison. The same full-scope workspace owner access as mapping administration is required. The agent receives the saved destination identity, mapped column names and match keys over its authenticated channel. It checks the exact local policy, database role and advertised schema, then reads matching rows in a read-only, repeatable-read transaction with verified TLS. Row security on the destination blocks verification because hidden existing keys could appear absent.

The first version handles complete tables of up to 100 present rows. Each value is limited to 4 KiB and each serialized side to 64 KiB including overhead. Oversize comparisons fail as a whole. No silent sampling or truncation occurs.

The server checks the mapping, permission version, table schema, keys, conversion rules and record revisions. It checks mapped formula calculation status and binds mirror previews to a published run. Disabled mirrors, failed refreshes and expired configured freshness windows block comparisons. A successful preview shows what the agent observed at comparison time. It does not track subsequent external edits or predict triggers, constraints or database defaults. Run again for a current snapshot. See [approval and audit](publish-reviews.md) for reviewing a snapshot. Writing requires a separate, explicitly enabled [PostgreSQL pilot](postgres-pilot.md) and manual confirmation.

## API and retention

Under `/api/v1/workspaces/{workspace}/destinations/{id}/mapping/previews`, POST a unique `request_id` and the saved mapping's `expected_version`. Retry with the same request ID to recover the same ticket. GET `/{ticket_id}` until `rows` is present. An empty array is a completed comparison. HTTP 409 indicates an unavailable, stale, replaced, failed or expired comparison. Verify the agent, data and mapping before requesting another.

Pending jobs have a two-minute polling window. Each agent lease lasts 30 seconds. Results expire ten minutes after creation. The regular worker removes expired payloads. Keys and destination values can appear in encrypted backups taken before cleanup. Restore quarantine clears previews. Command receipts contain the ticket only.

Rebuild the development API image and run `npm run test:connectors`, `npm run test:migrations` and `npm run test:responsive -- --grep 'outbound mapping'`. The disposable database checks exact before and after values and verifies that destination rows remain unchanged.
