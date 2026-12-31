# Delivery and recovery

Apply migration 35 and update the server, gateway, worker and agent. The [PostgreSQL pilot](postgres-pilot.md) remains manual and opt-in. No scheduled outbound publishing is enabled.

## Pause or resume

Open **Sources → Destinations → Field mapping** for a pilot destination. **Pause publishing** stops new attempts and cancels queued work. A write already issued to an agent may still commit. The pause applies across aliases with the same workspace and declared relation digest. Different hostnames pointing to the same physical database may have different digests.

You can check existing outcomes while paused. **Resume publishing** never replays cancelled work. Run a new comparison, review the current values and approve again before publishing. Controls require full owner access and use the destination version and control revision to reject stale changes.

## Check an uncertain result

1. Inspect **Decision history**. A missing receipt can mean that the destination committed but the agent or network stopped before confirmation. Do not repeat the write.
2. Wait for the original dispatch deadline. Choose **Check destination**. Keep the original destination configuration, schema, role and approved operations available. The agent checks the original mapped keys without changing data. PostgreSQL uses verified TLS and a transaction advisory lock. See [MySQL and SQLite](outbound-connectors.md) for their locking and connection requirements.
3. Use the result below. A comparison describes current values. It cannot establish which writer produced them, reconstruct intervening edits or verify external side effects.

| Check | Meaning and next step |
| --- | --- |
| Matched | Every expected key and mapped value matches, excluding omitted insert defaults. The hold clears. Do not repeat the write. |
| Unchanged | An unknown commit outcome currently matches the complete original snapshot. The hold clears. Retry only through a new preview, approval and publication. |
| Different | Partial changes, unrelated edits within the compared fields or a confirmed commit followed by a return to prior values require investigation. The hold remains. Inspect the destination and rerun the check after resolving the discrepancy. |
| Unavailable | Check agent connectivity, authorization, schema and local policy. The hold remains. A read request expires after 60 seconds and can be repeated. |

[Example of a paused destination with differing values](evidence/p4-09/recovery.png)

An unverified commit already has a positive commit response. Only a match with the intended values can clear that hold. An older attempt without comparison evidence stays blocked and requires manual investigation. There is no force-release button. No result reissues a write. A new publication always requires a fresh preview after successful reconciliation.

## Storage and restore

At dispatch the server retains the original comparison request including match keys, schema and target identity, an omitted-column mask, operation flags and fingerprints of both snapshots. This survives preview cleanup. Protect the database and its backups because keys may be sensitive. The recovery record contains no write patches, credentials or raw non-key cell values. Evidence clears after a definite result or successful reconciliation. Original delivery outcomes remain in history alongside the latest check. Audit events record control changes and completed checks.

Restore quarantine pauses existing controls, cancels queued writes, treats issued writes as unknown and invalidates outstanding checks. A backup cannot cover writes issued after it was taken. Inspect the destination independently before resuming after a restore.

## API and validation

GET `/api/v1/workspaces/{workspace}/destinations/{id}/mapping/recovery` returns the pause flag and revision. POST to the same path with `request_id`, `destination_version`, `expected_revision` and `action` set to `pause`, `resume` or `reconcile`. Include `preview_id` only for reconciliation. Use the original request ID for an exact retry. Fetch the deliveries list for the current outcome and resolution.

Run `npm run test:connectors` after rebuilding the development API image. Disposable fixtures suspend the agent during queue cancellation, discard final receipts after rollback and commit, advance the timeout, invoke the worker, alter destination values and exercise recovery through the authenticated agent. Run `npm run test:responsive -- --grep 'outbound mapping'` for Studio controls.
