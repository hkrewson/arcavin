# P11-03 · Shared snapshot authorization

[Pair settings](pair-snapshot-protocol.md) select the capture policy. The [server authorization code](../crates/managed/src/sync/pair_snapshot.rs) checks a manual requester or a scheduled pair against both stored grants. A single member's permission cannot authorize the other read.

## Attempt lifetime

1. The server locks the pair and checks the reviewed relationship, both grants, table access, source, enrolled agent, certificate and fresh connector offer. It derives two explicit projections from the saved schemas and mappings. A missing mapping still requires the recorded columns.
2. Migration 60 allows one active lease per pair. The server generates a new attempt ID and random lease token. A 20-second lease binds both projections, requester or scheduled identity, grants, relationship, source and agent revisions, certificate, target and agent policy. The database stores the pair and attempt IDs, expiration and a digest. Dispatch commits before the agent receives work.
3. The [connector check](../crates/connectors/src/pair_snapshot.rs) compares the local source, engine, target and current table or schema allowlist. Call it before reading and before returning results. Both tables must pass together. The policy digest excludes credentials. It detects changes reported by the agent and depends on the agent enforcing its local policy.
4. The server reconstructs the plan under lock and checks the receipt before accepting data. It repeats the checks and consumes the lease in the transaction containing both provisional publications. A rejection rolls back that transaction. Expired, replaced and consumed receipts cannot publish. Restore quarantine clears leases.

## Verification and scope

The local authorization run passed 163 API assertions. Revoking either grant after both provisional writes preserved both earlier publication IDs and left staging empty. The migration test cleared a live lease in a disposable restore transaction.

Run `npm run test:sync:pair-auth` with the development database, source and candidate API image. The [fixture](../crates/managed/src/sync/pair_access_test.rs) exercises manual and scheduled authorization with distinct grants, changed projections and revisions, wrong certificates, lost capabilities, expired leases, replay and revocation. It uses disposable source rows from the existing reader for provisional writes. The restricted viewer receives the same denial for real and nonexistent pairs.

Run `npm run test:migrations` for the upgrade and `bash scripts/cargo.sh test --locked -p arcavin-agent-protocol -p arcavin-connectors --lib` for protocol and local policy checks.

The shared authorization path is internal. The production agent still advertises no shared reads. [P11-04 through P11-06](phase-11.md#delivery-order) cover the database readers and integration with publication. Existing separate reads continue through the original worker.
