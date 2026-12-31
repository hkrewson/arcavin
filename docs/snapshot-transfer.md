# P8-02 · Snapshot transfer contract

The [agent protocol](agents.md) remains at version 2. Transfer version 1 defines how larger snapshots move in bounded messages. The gateway and agent can negotiate the contract. All connectors still use the [existing snapshot path](inward-sync.md) for ordinary requests. The [staging receiver](snapshot-staging.md) accepts authorized full and [incremental](incremental-transfers.md) frames. Operators can enable full snapshots separately for [PostgreSQL](postgres-snapshots.md) and [MySQL or SQLite](mysql-sqlite-snapshots.md).

## Compatibility and preflight

The agent adds the optional `Arcavin-Snapshot-Transfer: 1` HTTP header to its certificate-authenticated poll. The body stays compatible with strict protocol 2 decoders. The header accepts one canonical decimal integer from 1 through 65,535. Malformed or repeated offers return HTTP 400. A version mismatch on this extension leaves normal jobs available.

| Poll | Gateway response | Meaning |
| --- | --- | --- |
| Existing agent omits the header | No `transfer` member | Standard jobs only. This poll clears any previous offer. |
| New agent polls an older gateway | No `transfer` member | Continue standard jobs only. |
| Both recognize version 1 | `"transfer": "contract_v1"` | Both understand the message format. Connector execution requires separate enablement. |
| Agent offers a different positive version | `"transfer": "unsupported_version"` | No common transfer version. |

[Migration 42](../crates/metadata/migrations/0042_agent_transfer.sql) adds a nullable offer to each agent. The gateway records it with the heartbeat in the existing poll transaction. Rotation and enrollment reset it. A source must still be enabled and its agent enrolled and unrevoked. An offer 30 seconds old or older is unusable. Apply the migration with matching server, gateway and worker builds. Older protocol 2 agents can continue polling.

The normal start endpoint accepts an optional `transfer_version`. Omit it for the existing behavior. A workspace owner can require the new contract with the following request body on `POST /api/v1/workspaces/{workspace}/tables/{id}/sync`.

```json
{
  "request_id": "00000000-0000-4000-8000-000000000001",
  "transfer_version": 1
}
```

Use a fresh request ID for each new intent. When preflight fails, the server returns HTTP 409 with code `unsupported_transfer`, a non-retryable flag and a message identifying the first unmet condition. It checks the requested version, the source agent's recent matching offer and connector enablement in that order. Each connector requires its own extractor capability and API setting. The server never substitutes a smaller run for an explicit version requirement. Schedules and ordinary retries retain their existing behavior.

## Wire contract

The [Rust types and codec](../crates/agent-protocol/src/transfer.rs) define compact UTF-8 JSON. Each frame carries `version`, `run_id`, `attempt_id`, `lease_token` and one tagged `message`. Keep the same run and attempt throughout one consistent read. A replacement extraction needs a new attempt. Lease tokens stay private. The receiver must validate the frame against the authorized projection and the active lease.

| Message | Direction | Contents |
| --- | --- | --- |
| `open` | Gateway to agent, echoed to request the first incremental page | Connector, table, ordered column definitions and incremental flag for the lease |
| `checkpoint` | Gateway to agent | Zero-based page sequence, known IDs and fingerprints, final-page flag. An empty checkpoint uses one empty final page. |
| `begin` | Agent to gateway | Captured plan, source snapshot identifier and UTC capture time |
| `batch` | Agent to gateway | Zero-based batch sequence, changed rows and sorted unchanged IDs |
| `ack` | Receiver to sender | Sequence of the accepted checkpoint page or durable batch in the current direction |
| `finish` | Agent to gateway | Batch count, complete row count and encoded row bytes before incremental filtering |
| `abort` | Agent to gateway | Bounded connector error code |

For incremental runs, include `transfer_incremental: true` with version 1 and use a published mirror. The agent must advertise `Arcavin-Incremental-Transfer: 1` in addition to connector support. Each checkpoint acknowledgement requests the next page. The final acknowledgement returns JSON null.

Full transfers omit checkpoints and have no unchanged IDs. The empty snapshot finishes with zero batches, zero rows and two bytes for `[]`. The incremental contract must account for each present key exactly once. A missing checkpoint page cannot be treated as the end of the list.

## Version 1 budgets

| Unit | Ceiling |
| --- | ---: |
| Complete JSON frame in either direction, including metadata | 524,288 bytes |
| Checkpoint entries or combined changed and unchanged rows per page | 1,000 |
| Rows in the full snapshot | 10,002 |
| Compact UTF-8 row array including brackets and separators | 10,000,000 bytes |
| Logical staging per run across attempts, including staged metadata and unchanged IDs | 16,000,000 bytes |
| Run lifetime from creation, including retries | 120 seconds |
| Unacknowledged pages or batches per run | 1 |
| [Inactivity after dispatch](snapshot-recovery.md) | 30 seconds |
| Extraction attempts per run | 3 |

The [baseline](phase-8-baseline.md) motivates paging both directions. The staging and lifetime ceilings are provisional. Measure physical storage and elapsed time under load before enabling these defaults. The codec enforces individual message limits, declared finish bounds, schema projection, key widths and 4 KiB cells. It checks input size before parsing and caps the output buffer while encoding.

[P8-03](snapshot-staging.md) enforces cumulative budgets, sequence continuity, lease ownership, duplicate and replay handling, completion reconciliation and cleanup in durable storage for full snapshots. The worker rechecks capabilities when preparing an attempt. A poll acknowledgement alone cannot authorize a transfer. P8-04 adds the first opt-in extractor and P8-07 adds incremental transport.

## Verification

Run `bash scripts/cargo.sh test --locked -p arcavin-agent-protocol` for the [contract tests](../crates/agent-protocol/src/transfer/tests.rs). These cover an exact 512 KiB frame, one extra byte including escaped text, oversized inbound requests, paged checkpoints and unchanged IDs, unsupported versions and invalid keys, projections, cells and totals.

Rebuild the development image with `docker compose build api`, start `database` and `source`, then run `npm run test:migrations` and `npm run test:sync`. The [integration checks](../scripts/agent-checks.mjs) use the real agent plus authenticated polls with missing, invalid, incompatible and matching offers. They expire a heartbeat, verify permission checks and an empty run ledger after refusals, then exercise standard sync. The legacy agent case sends the previous protocol 2 request shape. The older gateway case uses a recorded response shape in the codec tests.
