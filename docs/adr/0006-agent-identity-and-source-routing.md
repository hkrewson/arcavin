# ADR 0006 — Certificate-bound outbound agents and structured source reads

Status: implemented locally, 2026-12-17.

Use a dedicated Rust mTLS listener and outbound Rust agents. Bind single-use, fifteen-minute bootstrap tokens to pre-provisioned certificate fingerprints. Store only token hashes; recheck the enrolled/revoked identity for every request. TLS identity comes from the handshake, never a proxy header. Operators retain CA signing keys outside runtime services. Rotation replaces the identity and fences old work immediately.

Keep source credentials and schema/table allowlists on the agent host. The server registers only an agent-local alias. Exchange versioned discovery/UUID-page requests with bounded output; do not add raw SQL, remote shell, Docker access or arbitrary connection strings to the protocol. Require read-only PostgreSQL accounts and transactions. Scope management and reads to unrestricted workspace owners until source-level delegation is designed.

Persist short-lived read jobs with leases, expiry, requester IDs and replay checks. Validate each result against the assigned agent/source, current lease and expected operation. Separate this request queue from the durable calculation worker and the future consistent snapshot sync ledger.

This adds an operator-managed PKI requirement and a separate gateway process, but avoids trusting HTTP headers or distributing database credentials through the manager. A compromised agent remains a trust boundary for the truth of its source data. Local development uses disposable certificates and a separately opted-in plaintext source fixture; the agent/server link has no plaintext fallback.

See [agent operation and protocol](../agents.md) for limitations and tests.
