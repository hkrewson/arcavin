# SEC-08 · Security logging and incident response

This runbook covers P13-06. Keep public ingress closed throughout recovery. Record UTC detection, acknowledgement, containment, recovery, verification and approval times in the private incident record. Include the site, event IDs, actions, operator and unresolved effects. Keep credentials, raw logs and database contents out of tickets and chat.

## Responsibilities

| Role | Responsibility |
| --- | --- |
| Deployment operator | Acknowledge the alert, isolate the site, preserve evidence, run containment and verify recovery |
| Workspace owner, verified separately | Confirm authorized changes, reclaim the account, review permissions and approve resumed work |
| Agent host operator | Isolate the lost identity, replace keys and database credentials and reconcile remote writes |

If the owner account is suspect, confirm identity through a trusted channel outside Studio. If host or database control is in doubt, keep the site offline and recover on a trusted host from a reviewed [recovery point](homelab.md). Preserve the pre-incident state privately.

## Alerts

From the release checkout on a lab.sh installation, run the following as the deployment operator. Replace the site name with the intended site. Use a single scheduled instance, for example once per minute with a scheduler that prevents overlap. Monitor nonzero exits and missed executions separately.

```sh
export ARCAVIN_SITE=main
node ops/homelab/security-alerts.mjs
```

The [relay](../ops/homelab/security-alerts.mjs) uses the site's existing Docker operator access for a read-only database transaction. It sends local syslog warnings tagged `arcavin-security` for owner codes, containment, account claims, resets, role changes, token issuance and agent registration, rotation or revocation. Each line includes UTC time, event type, workspace, resource, event ID and an operator action. Review the corresponding audit event privately to identify the actor. An unexpected change requires immediate confirmation and isolation if unrecognized.

On first use all matching historical events are included. Schedule a supervised first run. The private site file `security-alerts.json` stores sent event IDs. A failed batch retries on the next run and can repeat previously delivered messages. Deduplicate by event ID. The relay rereads matching history with a 16 MiB output limit and fails if exceeded. Keep a separate protected audit archive. Check local logger receipt and notification routing with an approved test event before relying on alerts. A successful logger exit cannot confirm human receipt. This relay does not detect failed sign-in bursts or protect logs from a compromised host.

## Suspected owner compromise

1. Block ingress, preserve evidence and stop application services, workers, gateways and script runners. Verify there are no other writers or external schedulers. Keep only the intended site's database running. Record unrelated principals, integration credentials and outstanding deliveries that need review.
2. Confirm the active human owner UUID against the deployment inventory. The following operator commands apply to a lab.sh site with the current schema and one active human owner. Set OWNER_UUID to that verified identifier. The first command invalidates existing credentials and cancels work. Use it only for a confirmed containment decision.

```sh
ops/homelab/lab.sh contain-owner "$OWNER_UUID"
ops/homelab/lab.sh owner-code
```

3. The [containment transaction](../ops/homelab/contain-owner.sql) clears password, enrollment, factor, challenge and recovery data, revokes owner sessions and API tokens, disables owner automations and cancels their queued runs and outstanding webhook delivery state. Ordinary owner-code issuance alone leaves existing access usable until setup completes. If code generation fails, keep isolation in place and retry issuance. Never restore compromised credentials.
4. Bring up only the API and Studio on isolated access. Transfer the fresh private owner code securely, claim the same username with a new password and enroll a fresh factor. Store new recovery codes offline. Verify the old access is rejected and the audit trail contains containment, issuance and claim events.
5. Review other accounts, service tokens, permissions, source configurations, publications, schedules and queued jobs before restarting workers. Rotate affected credentials separately. Reconcile external operations already in flight. Cancellation cannot undo delivered requests. Re-enable reviewed rules individually after owner approval.

## Lost agent identity

1. Isolate the host and pause affected work. Record the agent ID, source aliases, active leases and outstanding write receipts. If no trusted replacement is ready, revoke immediately. A revoked agent needs a new registration.
2. For controlled replacement, generate a new key and certificate on a trusted host and verify the fingerprint independently. Rotate the registered identity with its current version. Confirm the prior identity is rejected, existing leases are cancelled and affected write permissions are disabled. Rotate exposed database credentials independently.
3. Follow [agent recovery](agent-security.md) to restore reviewed policy and enroll. Verify one new read job, check the corresponding audit events and reconcile ambiguous writes before restoring schedules or approving destinations. Escalate loss of the issuing authority to a full trust replacement.

## Local rehearsal on 2027-01-02

Run `npm run test:incident` using the development Compose fixtures with current candidate images, then `npm run test:application` with the [packaged site prerequisites](application-validation.md). The workspace integration job runs both. The incident fixtures use synthetic identities and disposable databases. The packaged test captures logger arguments locally.

| Scenario | Containment verified | Recovery verified | Evidence |
| --- | ---: | ---: | --- |
| Compromised owner | 120 ms | 365 ms | Wrong owner rejected, stale session and edit, password, token, setup and recovery codes rejected, queued rule cancelled after a worker tick |
| Lost agent | 186 ms | 207 ms | Prior certificate and leased completion rejected, cancelled work stayed cancelled, fresh job completed, replacement revocation verified |

Times are cumulative from the automated response start in the second local run. Owner recovery ends at authenticated account access and agent recovery at fresh job completion. Detection, operator decisions, host isolation, service restarts and external reconciliation are excluded. These measurements do not predict live incident duration.

The [incident tests](../scripts/incident-checks.mjs) verified seven alert records per fixture, retry after simulated delivery failure and duplicate suppression. Fixture credential values were absent from the checked audit and outbox rows, application and gateway output, alert lines and relay state. The packaged test passed 27 HTTPS checks, refused online containment, completed offline containment and recovery-code issuance, and captured four alerts followed by zero repeats. Live notification routing, operator timing and independent review remain outstanding.
