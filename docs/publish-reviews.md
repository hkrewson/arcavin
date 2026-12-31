# Approval and audit

In **Sources → Destinations → Field mapping**, choose **Preview changes** or expand **Decision history** and open the latest preview. Review the entire plan before confirming. Filters change which rows you see. They never narrow the approval.

- **Approve plan** requires a completed comparison with at least one insert or update and no conflicts. Approval records a decision only. It sends no command to the agent.
- **Reject plan** closes a review without approving changes. Rejected plans require a new dry run.
- **Revoke approval** withdraws an active decision. Start a new dry run to request approval again.

[Example review with synthetic data](evidence/p4-07/review.png)

## What the decision covers

A full-scope workspace owner can review a plan, including one they requested. Another full-scope owner may revoke it. This phase does not enforce separate requester and approver roles.

The server reconstructs the [dry run](publish-previews.md) for each decision. A SHA-256 digest binds the workspace, destination, preview, versioned mapping, access revision, warehouse fingerprint, observed destination values and proposed changes. The API requires the full digest. Studio shortens it for display.

A new preview replaces the previous one. The original ten-minute deadline still applies after approval. Warehouse edits, new mirror publications, schema changes, withdrawn permissions and expired or revoked approver credentials can invalidate or block a decision. A workspace access revision also invalidates earlier approvals. Studio rechecks an open preview every 15 seconds. A historical entry alone never grants authority.

The destination is observed during the comparison. Approval does not detect external edits made since then. The [PostgreSQL pilot](postgres-pilot.md) checks the active decision at dispatch and the observed destination values inside the write transaction.

## Audit and API

Migration 33 adds an append-only decision table for the application role. Each accepted decision records its timestamp, owner identity and display name, internal token ID, mapping version, destination, preview ID, digest, expiry and counts. It retains no cell values, record keys or token secrets. The decision, audit event, outbox event and retry receipt commit together. Restore quarantine removes previews, so restored history cannot authorize publishing.

Use `/api/v1/workspaces/{workspace}/destinations/{id}/mapping/reviews` with full owner access.

- GET returns up to 50 recent decisions and a candidate preview ID. Fetch the preview to verify current status. A replaced, invalid or expired preview is unavailable.
- POST accepts `request_id`, `preview_id`, `digest` and an `action` of `approve`, `reject` or `revoke`. Retry the same command with its original request ID after a lost response. The receipt reflects the original decision. HTTP 409 requires a fresh check of the preview and history.

Run `npm run test:connectors` against the rebuilt API image for authorization, digest mismatch, duplicate decisions, replay, revocation, expiry, conflicts, audit retention and unchanged destination rows. Run `npm run test:responsive -- --grep 'outbound mapping'` to exercise confirmation, reopening and revocation in Studio.
