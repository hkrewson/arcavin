# Homelab alpha readiness

[P1-11 local acceptance](evidence/p1-11/acceptance.md) passed with an isolated manager, restored manager and agent project on one Docker host. The separate [homelab profile and recovery runbook](homelab.md) are ready for host-specific acceptance. Allow time for an installation rehearsal and observation with noncritical data.

## Minimum useful deployment

1. **P1-09 usability — implemented locally:** persistent graph/list authoring, reviewed native relationship creation, related-record navigation/contextual creation, source discovery, and mirror configuration/history. See [Studio workflows](studio-workflows.md). Agent enrollment and source configuration still use administrator tools.
2. **Deployment and recovery** have been rehearsed on isolated local volumes. The profile adds private credentials, a compiled Studio build over HTTPS, separate application and migration identities, an optional mTLS gateway and encrypted database archives. See [verification](recovery-verification.md).
3. **Acceptance/fixes (roughly 1 session, plus observation):** import representative noncritical data, exercise reconnects and interrupted sync, confirm permissions, and test upgrades and rollback/recovery instructions. Observe resource usage and real work before choosing useful load and latency targets.

The [MCP adapter](mcp.md) and JavaScript contract examples are available locally. Running arbitrary user JavaScript is still a later isolation/security milestone and is not part of this estimate.

## What “usable” means here

One manager, worker and remote agent; PostgreSQL sources; managed tables/formulas; bounded inward snapshots; native and platform relationships; practical Studio workflows; a verified backup/restore path. This does not promise MySQL/SQLite, outbound sync, HA, row/field ACLs, unlimited snapshots, an extensive formula function library or general many-to-many authoring.

The root Compose file remains development-only with public fixture credentials. Use the separate homelab profile for deployment. Off-host storage, retention, trusted certificates, network access and an actual second host still require site-specific verification.
