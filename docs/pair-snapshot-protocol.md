# P11-02 · Pair capture settings and negotiation

Migration 59 adds a capture policy to each mirror pair. New and upgraded pairs start with `separate`. The migration keeps the pair version, cadence, due time, missed intervals and prior publications. “Published together” still refers to warehouse publication. It says nothing about how many source transactions produced that publication.

## Owner command

Use the [pair API](mirror-pairs.md) with a new request ID. The list returns `capture_mode` on each pair. The following example shows the shape of a request to require a snapshot.

```json
{
  "request_id": "7c977216-e958-4168-9b53-83233d7a6410",
  "change": {
    "action": "set_capture",
    "id": "938ebb71-d75d-4228-b9bf-821618eace0d",
    "expected_version": 2,
    "capture_mode": "shared_snapshot"
  }
}
```

The command checks the workspace, pair permissions, current version and both idle members. A successful change increments the pair version and records the mode in the audit event. Replaying the same request returns its receipt. A cadence change leaves the capture policy in place. Changing capture policy leaves the schedule in place.

Keep `ARCAVIN_PAIR_SNAPSHOTS=false` until execution support is ready. Requiring a snapshot needs pairing enabled, the new operator switch enabled and a fresh offer for the source connector. A disabled switch returns 403. A stale version or missing capability returns 409. An owner can pause or explicitly return to `separate` after losing snapshot support while pairing remains enabled.

## Protocol 2

On the authenticated poll, send exactly one header with value `1` per supported engine. The protocol version and poll body stay unchanged.

| Engine | Header |
| --- | --- |
| PostgreSQL | `arcavin-postgres-pair-snapshot` |
| MySQL | `arcavin-mysql-pair-snapshot` |
| SQLite | `arcavin-sqlite-pair-snapshot` |

The gateway acknowledges accepted engines in an optional response field, for example `"pair_snapshot": {"version":1,"connectors":["postgresql"]}`. Missing, repeated or unsupported values omit that engine. No accepted engines means no response field. An agent must receive an acknowledgment for its own engine and version. Older gateways can ignore the headers. Existing large and incremental transfer offers confer no pair capability.

Each authenticated poll replaces the stored offer. Its timestamp must match the latest heartbeat and be less than 30 seconds old. Rotation and enrollment clear prior capabilities. A poll identifies protocol support only. Permissions and source eligibility still apply.

## Execution boundary

This step defines the contract. The shipped agent advertises no pair snapshot engines yet. Tests simulate a capable agent over the authenticated channel. Even with that offer, a required pair cannot enter the separate-read path. Manual dispatch conflicts and scheduled dispatch records a blocked slot. Readers keep the last publication. The [authorization checks](pair-snapshot-authorization.md) bind both members to one attempt. [Phase 11](phase-11.md) tracks connector execution, publication and Studio work.

## Local checks

After building the candidate API image with the development database and source running, use Node.js 24 and Playwright Chromium for the following checks.

```sh
npm run test:migrations
bash scripts/cargo.sh test --locked -p arcavin-agent-protocol
npm run test:sync:pair-protocol
npm run test:sync:pairs
npm run test:sync:pair-schedule
npm run test:sync:pair-reports
npm run api:check
npm run typecheck
```
