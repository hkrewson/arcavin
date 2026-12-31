# P4-11 · Phase 4 deployment acceptance

## Scope

Phase 4 qualifies manual, reviewed publishing to disposable PostgreSQL, MySQL and SQLite targets. A source remains read-only. Deployment never adds write credentials, mounts a writable database or approves an operation. External deletes, scheduled publishing and automatic two-way synchronization remain outside this pilot.

## Acceptance results

The release passed the 18 targeted browser checks across Chromium, Firefox and WebKit and the 66 Chromium checks. The suites overlap. The browser exercises use simulated responses. The separate agent integration run passed 48 transport checks plus TLS rejection tests and 1,088 API assertions. The latter count includes polling and can vary by run.

The preparation and automation suites passed. The disposable crash and restore rehearsal returned to verified HTTPS reads and writes in 13 seconds on the test machine. That timing excludes archive transfer and operator review.

The release retained migration 35. The candidate and previous API returned matching quality reports on an isolated restore. All three mirrors retained 92 present records in total. No missing or duplicate keys or unmatched child links appeared in the rehearsal. The live upgrade preserved the data fingerprint, both scheduled mirror intervals and the third mirror's existing settings. Studio assets matched the release build. Readiness, login enforcement and the remote heartbeat passed. No live destination was enabled. Encrypted off-host backups from before and after the upgrade were downloaded and restored in isolation. The second check used the expanded publishing assertions.

## Acceptance checks

| Exercise | Required result |
| --- | --- |
| Warehouse | Quality reports distinguish missing keys, duplicates, retained local work and broken relationships. Restricted users cannot retrieve reports. |
| Preparation | A reusable script previews a local change without modifying rows. Attempts to overwrite a source-owned column fail. |
| Authority | A viewer cannot control recovery. Stale approvals and changed grants fail. Revoke an approval while the agent is paused with work queued. On the next poll the agent receives no write, the delivery is cancelled and replay fails. |
| Delivery | On each engine, change a destination after approval and require a conflict. Force a constraint failure and compare the entire fixture. Verify successful inserts and updates, null policy, untouched rows and a subsequent comparison with no changes. |
| Lost receipt | Drop a success receipt, expire the dispatch and check the destination. Require a match without repeating the write. Also test rollback, changed data and a blocked retry on PostgreSQL. |
| Restore | Reject corrupted archives, a wrong key and an initialized target. Disable destination grants and agent access. Pause controls, remove previews and preserve mappings and review history. |
| Restart | Check the same restore assertions before startup and again after worker activity and enrollment of a separate test agent. No prior publication may restart. |

The restore rehearsal seeds four synthetic histories in the encrypted archive. A queued delivery must become cancelled. An issued delivery must become unknown with its evidence retained. An interrupted check must become unavailable with no active lease. A verified delivery must remain verified. A restored review is historical evidence and cannot authorize another write.

## Operator walkthrough

Use a separate disposable table and dedicated credentials. The browser suite simulates a book catalog. The connector suite uses prices with a text key, a quantity and an unrelated row. These tests exercise different layers of the workflow.

1. In **Sources → Synchronization**, review the warehouse mapping, publication time and key coverage. Check linked rows. Resolve unexpected retained or unmatched records before continuing.
2. Preview a [preparation workflow](phase-4.md) on a local field. Check the before and after values. Verify that the original source fields remain unchanged.
3. Configure a [PostgreSQL pilot](postgres-pilot.md) or a [MySQL or SQLite pilot](outbound-connectors.md). Confirm the agent, engine, alias and exact table in **Sources → Destinations**. Grant only the operations needed for this exercise.
4. Map the key for matching and the quantity for warehouse ownership. Leave other fields unmapped. Review null behavior. Run a comparison and inspect every proposed change, including rows hidden by filters.
5. Approve a clean plan. Change one mapped destination value independently before confirming **Publish changes**. Expect a conflict. Compare again and review the changed value before approving a new plan.
6. Confirm once. Verify the resulting values independently and check that another preview proposes no writes. For a missing receipt, pause publishing and follow [delivery recovery](delivery-recovery.md). Never infer failure from a timeout.
7. Pause publishing, remove the test grants and disable the agent pilot. Check decision history and confirm no queued work remains. A write already issued may still commit.

## Repeat the checks

Use the development Compose project, local browser engines and unused loopback ports 19443 and 19444. The homelab test creates isolated projects, interrupts its own database and removes its own test volumes.

```sh
npm run check
docker compose up -d --wait database source
docker compose build api
npm run test:migrations
npm run test:preparation
npm run test:automations
npm run test:connectors
npm run test:phase-four:browser
npm run test:browser
npm run build:homelab
npm run test:homelab
```

## Release rollback

Before cutover, verify an encrypted off-host copy, check the active agent and mirrors, retain the previous images and capture a final archive while writers are stopped. Compare data fingerprints across the upgrade. Check readiness, unauthenticated access denial, Studio assets, the agent heartbeat, sync errors and destination grants.

For the migration 35 release pair, run the following on the deployment host from the project root with the backup key path supplied in the environment. Use a pre-upgrade archive and two local image tags.

```sh
bash ops/homelab/rehearse-rollback.sh "$ARCHIVE" "$CANDIDATE_IMAGE" "$PREVIOUS_IMAGE"
```

The rehearsal starts the candidate API and then the previous API against one isolated restore. It checks image identities, authenticated access and matching mirror reports. It refuses expanded destination formats or unresolved deliveries. It does not change the live deployment.

If rollback is needed, stop new publication, wait for issued work and resolve uncertain outcomes. For a compatible database without expanded offers, return the agent to the previous image first, then restore the previous server, gateway, workers and Studio together. Check health and data again. If newer offers exist, keep the compatible release available for reconciliation. A database restore requires separate review of intervening changes and external commits. Restoring Arcavin cannot undo an external write.
