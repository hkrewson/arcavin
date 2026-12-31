# PostgreSQL publishing pilot

This pilot commits real inserts and updates. Use a disposable database. Arcavin cannot determine whether a target contains production data. There is no undo action, scheduled delivery or deletion.

## Enable one table

1. Apply migration 34 and update the server, worker and agent gateway before upgrading the agent. Keep the worker running for expiry checks.
2. Configure the exact table and dedicated PostgreSQL login in the [agent destination file](destinations.md). Add `"pilot": true` inside that one destination entry and restart the agent. Omission defaults to false. Changing the advertised policy clears existing grants. Read-only sources cannot receive publication tasks.
3. Use an ordinary table with one supported primary key. The pilot rejects row security, custom triggers, rewrite rules, inheritance and partitioning. Review defaults, generated expressions and constraints separately. They can have effects beyond the values shown in Studio.
4. In **Sources → Destinations**, grant only the needed operations. Save the [field mapping](publish-mappings.md). Run a [comparison](publish-previews.md) and [approve](publish-reviews.md) a conflict-free plan containing changes.
5. Choose **Publish changes**. Check the alias, schema, table and complete change counts. **Confirm publication** requests one attempt for the whole plan, even if some rows are hidden by a filter. Treat confirmation as final. A request already issued to an agent cannot be withdrawn.

[Confirmation example with synthetic data](evidence/p4-08/pilot.png)

## What happens during publication

The server requires full owner access and the reviewed digest. It records a single attempt per preview. At dispatch it checks the requester and approver credentials, destination grant, mapping, warehouse input and approval again. The agent receives the approved patches over the authenticated channel. No arbitrary SQL is accepted.

The agent matches the local policy and uses verified TLS. It checks the table, privileges, key presence and mapped before-values in a repeatable-read transaction. Update-enabled plans lock matching rows. Missing keys use plain inserts, so a competing insert cannot turn into an overwrite. Updates change only the approved columns. No destination-only row is targeted.

The agent reads back the affected keys before committing. It then opens a fresh read-only transaction to verify the committed values. Unmapped columns and other database side effects are outside that check. The comparison limits apply. Dispatch must start within 45 seconds and before approval expiry. The agent has an eight-second execution timeout.

## Results and recovery

Open **Decision history** to see recent attempts. Only **verified** confirms a successful readback.

| Result | Meaning |
| --- | --- |
| Queued or issued | Waiting for dispatch or an agent receipt. Do not resubmit. |
| Cancelled | No dispatch. Check access and freshness before a new comparison. |
| Conflict or failed | No commit attempted. Inspect the target, correct the issue and start a new comparison. |
| Unknown | Commit status is uncertain. Check the destination directly. |
| Unverified | Commit returned successfully and the subsequent readback could not confirm the expected state. Inspect the target directly. |

Unknown and unverified outcomes block another delivery for the same workspace and declared relation. Use [delivery recovery](delivery-recovery.md) to check an ambiguous result. There is no automatic replay. Restore quarantine cancels queued requests and treats issued requests as unknown. A restored backup cannot account for later external commits. Reconcile the target before enabling any pilot after restoration.

## API and testing

Use `/api/v1/workspaces/{workspace}/destinations/{id}/mapping/deliveries`. GET lists the latest 50 attempts. POST requires `request_id`, `preview_id` and the full `digest`. Replaying the original command returns the original queue receipt. Check GET for the current outcome. Delivery records store identifiers, state and timestamps. Unresolved attempts retain the comparison keys and fingerprints described in the recovery guide.

Rebuild the development API image and run `npm run test:connectors`, `npm run test:migrations` and `npm run test:responsive -- --grep 'outbound mapping'`. The disposable fixture changes a target value after approval, forces a constraint failure on the second write, verifies rollback, publishes a mixed insert and update, and checks the untouched key and a clean subsequent comparison.
