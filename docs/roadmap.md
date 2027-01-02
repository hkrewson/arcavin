# Arcavin roadmap

Arcavin is a self-hosted relational workspace. People can organize data in tables, connect records across tables, calculate values, build dashboards and automate tasks. Agents can refresh local copies of selected PostgreSQL, MySQL and SQLite data while preserving local annotations.

## Direction

[Phase 10](phase-10-acceptance.md) delivered shared schedules and atomic publication for two related mirrors. [Phase 11](phase-11.md) is active. Its goal is to let owners require both reads to see one committed source state. The [baseline](phase-11-baseline.md) reproduced inconsistent reads on all three connectors. The next seven phases are planned. The [delivery backlog](backlog.md) lists individual acceptance checks.

| Phase | What users gain | Decision at completion |
| --- | --- | --- |
| [12 · Connections](backlog.md#phase-12) | Choose direct access or a remote reader in one workflow | Can a local installation work without remote infrastructure while existing agents retain their protections? |
| [13 · Security and administration](backlog.md#phase-13) | Protect accounts, review access and rotate credentials | Can an operator demonstrate least privilege and recover safely from a compromised identity? |
| [14 · Interfaces](backlog.md#phase-14) | Build and publish a working application from related data | Can a user complete an everyday task without opening the underlying tables? |
| [15 · Collaboration](backlog.md#phase-15) | Work together with understandable history and notifications | Can multiple users work safely through conflicts and access changes? |
| [16 · Installation and operations](backlog.md#phase-16) | Install, upgrade, observe and recover a workspace | Can another operator run and restore it using the shipped instructions? |
| [17 · Private beta](backlog.md#phase-17) | Use Arcavin in a limited, monitored pilot | Is there enough evidence to expand the pilot, hold it or roll it back? |
| [18 · Cloud data warehouses](backlog.md#phase-18) | Preview selected data, mirror tables and run live reports within query limits | Can an operator verify access, cost controls, data accuracy and recovery with the first read-only adapter? |

## Security before public access

[SEC-06](agent-security.md) passed local validation for P12-02, P12-03 and P13-04. [SEC-07](application-validation.md) passed locally on packaged Studio and API images. [SEC-08](incident-response.md) passed local P13-06 incident rehearsals. Open the [security validation dashboard](security-dashboard.html) for stage results and evidence. Update the [CSV tracker](security-tracker.csv) and run `npm run security:dashboard` after each review.

The [security backlog](backlog.md#security-before-public-access) starts now alongside Phase 11. Keep installations private while this work proceeds. Use OWASP ASVS Level 2 as the verification baseline and record gaps for each release candidate.

1. **Prevent and detect (SEC-01 and SEC-02).** Keep repository protections enabled and monitor deployed images daily between releases.
2. **Remediate infrastructure (SEC-03A).** Prioritize the shared reverse proxy, management integration, database images and management agents. Verify backups, routing, access, data and recovery after each change.
3. **Harden Arcavin images (SEC-03B).** Minimize runtime dependencies, check configuration and privileges, and require verifiable signatures, inventories and provenance for each deployed digest.
4. **Protect accounts and data (SEC-04, SEC-05, SEC-06, SEC-07).** [SEC-04](studio-accounts.md#sec-04-verification) and [SEC-05](authorization-verification.md) are verified locally. Confirm the deployment origin, key, device enrollment and operator recovery at rollout. Verify identity, permissions, connectors and script isolation, then test the running application in a disposable environment.
5. **Prepare operations (SEC-08, SEC-09, SEC-10).** Rehearse response and recovery, validate restricted ingress in isolation and obtain an independent assessment before deciding whether to allow remote access.

Record separate decisions for identity-gated access and unrestricted public access. A passing build or review does not change network access. Reuse evidence in Phase 17 and reassess any changes since the review.

## Cloud data warehouse connectors

Define the reusable connector contract alongside the isolated reader in [Phase 12](backlog.md#phase-12). Exercise permissions and credential rotation in [Phase 13](backlog.md#phase-13) with a test adapter. This keeps cloud accounts and billable queries out of the private beta requirements.

After the [Phase 17 release decision](backlog.md#phase-17), pilot BigQuery as the first read-only implementation. Use local mirrors for repeated exploration and live queries for reports that need current warehouse data. Show the data source and last refresh time in both modes. Require a separate decision for outbound writes.

## Product boundaries

- Managed tables work independently. Direct connections will use an isolated connector service. Remote agents remain available for private networks and host-local files. Each connection has one explicitly selected route.
- Start with reads. Keep publishing separately authorized and disabled by default in the pilot. Defer new database engines through private beta. Automatic bidirectional sync, arbitrary SQL, remote schema administration and cross-source transactions remain out of scope through Phase 18.
- Try three low-risk workflows throughout development. Track a reading list with local notes, manage a shared inventory and publish a related-data dashboard. Record friction, recovery steps and unresolved issues without copying private records into evidence.
- Keep Studio consistent across connections, sync, interfaces, automations, administration and history. Check keyboard, narrow-screen and assistive technology use as each workflow changes.
- Address security or data-loss defects when discovered. Keep releases, migrations, live feature activation and any wider exposure separate decisions. Passing a phase does not authorize deployment.
