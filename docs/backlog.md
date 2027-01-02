# Delivery backlog

See the [roadmap](roadmap.md) for release decisions and [Phase 11](phase-11.md) for current work. [SEC-01](github-actions.md#sec-01-repository-review) and [SEC-02](security-monitoring.md) are complete. [SEC-03A](infrastructure-remediation.md) and [SEC-03B](container-hardening.md) are active. [SEC-04](studio-accounts.md#sec-04-verification) is complete locally, including P13-02 and P13-03. [SEC-05](authorization-verification.md) is complete locally, including P13-01 and P13-05. See the [security tracker](security-tracker.csv) for status and follow-up. Other items below are planned unless marked otherwise. Follow the listed order within each phase unless a dependency or security finding changes priority. Close an item with reproducible evidence, remaining limitations and an updated status. Each phase ends with a review of its roadmap decision.

## Security before public access

[SEC-06](agent-security.md) passed local validation for P12-02, P12-03 and P13-04. [SEC-07](application-validation.md) passed locally on packaged Studio and API images. [SEC-08](incident-response.md) passed local P13-06 incident rehearsals. Open the [security validation dashboard](security-dashboard.html) for stage results and evidence. Update the [CSV tracker](security-tracker.csv) and run `npm run security:dashboard` after each review.

Start with repository controls. Keep public ingress disabled. Track evidence against the [roadmap decision](roadmap.md#security-before-public-access) and reuse matching phase tests. Record each unresolved finding with severity, exposure, owner, review date and disposition.

| ID | Work | Acceptance |
| --- | --- | --- |
| SEC-01 | GitHub protections and dependency remediation | Verify Dependabot alerts and security updates, secret scanning and push protection. Review initial alerts, CodeQL and outstanding dependency PRs. Test fixes, record deferred updates and verify affected alerts after merge. |
| SEC-02 | Continuous vulnerability monitoring | Scan deployed digests daily, including infrastructure images, independently of weekly builds. Check advisory database freshness and CISA KEV. Test notifications for new findings and missed scans. |
| SEC-03A | Infrastructure remediation | Verify the deployed digests and advisory freshness. Assess Traefik, Arcane MCP, PostgreSQL on both hosts, Arcane manager and agent. Record applicability and ownership. Stage patched versions with rollback, test routes and authentication, confirm database recovery and paired sync, then rescan. Document unresolved exposure and review dates. |
| SEC-03B | Arcavin container hardening and supply chain | Minimize dependencies in the server, Studio and runner images. Assess remaining package findings for applicability. Scan container and deployment configuration, verify least privilege, sign images and bind inventories and provenance to digests. Demonstrate rejection of untrusted artifacts. |
| SEC-04 | Authentication, MFA and sessions | Require an authenticator app or passkey for every human account. Test sign-in limits, recovery, expiry, revocation and session cookie protections. |
| SEC-05 | Authorization and API verification | Use P13-01 and P13-05 to verify denied operations across roles, tokens, records, exports and automation. Test API request limits and restricted data handling. |
| SEC-06 | Remote agents and script isolation | Verify P12-02, P12-03 and P13-04. Test revocation, destination restrictions, credential separation, script resource limits and isolation with disposable fixtures. |
| SEC-07 | Isolated application testing | Exercise authenticated and anonymous flows against a disposable release candidate with synthetic data. Record scope, repeatable checks, findings and retest results. |
| SEC-08 | Security logging and response | Verify redacted audit records and actionable alerts. Rehearse containment, credential rotation and recovery under P13-06. Record response times and ownership. |
| SEC-09 | Public ingress hardening | Validate TLS, host restrictions, identity gating with MFA, rate limits, headers and origin protection in isolation. Verify database and gateway stay private and rehearse rollback. |
| SEC-10 | Independent assessment and readiness decision | Obtain independent review against ASVS Level 2. Resolve and independently retest critical and high risks. Record residual risk, scope, hold or proceed decision and rollback owner. Require separate authorization for exposure. |

## Phase 12

Connections and agent architecture. Start after the paired snapshot contract stabilizes. Preserve the [existing agent protocol](agents.md) for installed readers.

| ID | Work | Acceptance |
| --- | --- | --- |
| P12-01 | Define connection boundaries | Document where credentials live, who authorizes each operation and how managed, direct and remote routes fail. Record current agent compatibility tests. |
| P12-02 | Separate gateway privileges | Give the gateway a restricted database role. Exercise enrollment, leases and completion and verify unrelated table and account operations are denied. |
| P12-03 | Strengthen reader policy | Enforce local table, column, operation and transfer limits. Reject requests outside policy even when the manager initiates them. Isolate writer identity and secrets. |
| P12-04 | Package a local connector service | Reuse connector validation in a restricted process with scoped network and file access. Keep credentials out of Studio responses, logs and the API process. |
| P12-04A | Define the reusable cloud data warehouse connector framework | Use a test adapter on direct and remote routes to verify typed discovery, query estimates, paged reads, cancellation and capability checks. Reject unsupported snapshot guarantees. Run existing connector tests without cloud credentials or dependencies. |
| P12-05 | Direct PostgreSQL and MySQL reads | Test verified TLS, restricted roles, discovery, refresh, revocation and snapshot compatibility with disposable databases. |
| P12-06 | Local SQLite reads | Test approved read-only directories, replacement, stale files and path restrictions. Reject files outside the approved directory. |
| P12-07 | Unify Connections and Synchronization in Studio | Create, test and inspect either route. Show active permissions, last successful capture and actionable failures. Confirm no silent route change. |
| P12-08 | Upgrade and compatibility | Demonstrate a managed-only installation, a direct reader and an upgraded remote reader. Verify existing mirror IDs, schedules, local edits and rollback. |

## Phase 13

Security and administration. Build on [identity policy](identity-policy.md) and [access rules](access-control.md). Cover direct and remote installations.

| ID | Work | Acceptance |
| --- | --- | --- |
| P13-01 | Threat model and access matrix (SEC-05 complete locally) | Trace owner, editor, viewer, service and backup access. Record denied operations and owners for unresolved risks. |
| P13-02 | Multifactor sign-in and recovery (SEC-04 complete locally) | Test enrollment, challenges, recovery codes, rate limits, lost-device recovery and administrator lockout prevention. |
| P13-03 | Session and token management (SEC-04 complete locally) | Show active access, expiry and last use. Revoke individual sessions and tokens and verify subsequent requests fail. |
| P13-04 | Secrets and certificate lifecycle | Warn before expiration. Rehearse rotation and revocation. Minimize agent backup contents and verify independent recovery keys and host-side encryption. |
| P13-04A | Rehearse warehouse access changes | Use the P12-04A test adapter to rotate a connector-local identity, revoke access during a paged read and reject stale results. Check that credentials stay out of Studio, API responses and logs. |
| P13-05 | Effective permissions and audit (SEC-05 complete locally) | Explain grants and denials across views, exports, interfaces, automations and source administration. Audit changes without exposing secrets or restricted values. |
| P13-06 | Incident rehearsal | Simulate a lost agent identity and a compromised owner in isolation. Prove containment, recovery and rejection of stale work. |

## Phase 14

Interfaces and application building. Use Phase 13 permissions throughout.

| ID | Work | Acceptance |
| --- | --- | --- |
| P14-01 | Benchmark everyday tasks | Capture steps and obstacles for a reading list, inventory and dashboard built from a clean workspace. |
| P14-02 | Simplify interface creation | Choose a table or view, select a layout and preview with a restricted audience before publishing. |
| P14-03 | Related records and forms | Navigate, create and edit permitted records in context. Preserve drafts and explain computed or source-owned fields. |
| P14-04 | Dashboard configuration | Configure filters, charts, summaries and drill-downs. Reconcile CSV with displayed totals and expose freshness and capture mode. |
| P14-05 | Publishing and recovery | Review changes, publish a version, withdraw it and restore a previous version. Retest changed permissions and mobile access. |

## Phase 15

Collaboration and daily productivity. Exercise the Phase 14 applications with separate users.

| ID | Work | Acceptance |
| --- | --- | --- |
| P15-01 | Shared and personal views | Verify ordering, pins, visibility and personal preferences remain predictable across users and devices. |
| P15-02 | Concurrent editing | Resolve conflicting changes without losing drafts. Test refresh during editing, reconnect and permission loss. |
| P15-03 | Comments and notifications | Deliver relevant mentions and replies with preferences, deduplication and authorization checks at delivery and open. |
| P15-04 | Activity and history | Trace manual, automated and synchronized changes. Verify safe recovery for eligible edits and redact inaccessible history. |
| P15-05 | Automation usability | Preview affected records and permissions, explain failures and retry safely. Verify repeated delivery cannot duplicate effects. |
| P15-06 | Multi-user pilot | Complete shared tasks on desktop and phone with keyboard, touch and screen reader checks. Record workflow regressions for triage. |

## Phase 16

Installation and operations. Retain existing [backup and restore protections](scheduled-backups.md).

| ID | Work | Acceptance |
| --- | --- | --- |
| P16-01 | Minimal installation | Start a fresh managed workspace, create an owner and enter records without an agent or connector setup. |
| P16-02 | Optional services | Enable direct access, remote readers and isolated automation services separately. Diagnose missing configuration before startup. |
| P16-03 | Reproducible releases | Pin images and verify the runtime user can read every Studio asset. Validate configuration, space and schema compatibility before downtime. |
| P16-04 | Upgrade and rollback | Rehearse a failed upgrade, restore the compatible image and database, and compare permissions, data, schedules and published assets. |
| P16-05 | Operator health | Surface stale mirrors, certificate expiry, failed backups, storage pressure and stalled workers with actionable remediation. |
| P16-06 | Independent restore | Have a second operator recover a disposable site from encrypted backups. Record recovery time and confirm external work stays paused until approved. |

## Phase 17

Private beta stabilization. Begin with a restricted audience and low-risk data after the operations rehearsal.

| ID | Work | Acceptance |
| --- | --- | --- |
| P17-01 | Define pilot thresholds | Set workload sizes, latency and recovery targets, incident contacts, stop conditions and an exit plan before inviting participants. |
| P17-02 | Exercise real workflows | Track completion, errors, support requests and usability friction across the three applications over a defined pilot period. |
| P17-03 | Performance and reliability | Measure concurrent editing, reporting, synchronization and recovery under sustained load. Compare against the agreed targets. |
| P17-04 | Accessibility review | Test critical paths with keyboard, screen reader, zoom and physical phones. Retest defects with affected users. |
| P17-05 | Independent security review | Refresh SEC-10 evidence for changes to authentication, authorization, connectors, scripts, exports and recovery. Resolve and independently retest critical and high-risk findings before expansion. |
| P17-06 | Release decision | Publish evidence, known limits, open issues and rollback instructions. Record an explicit expand, hold or revert decision. |

## Phase 18

Cloud data warehouses. Start the read-only BigQuery pilot after the Phase 17 review clears expansion. Reuse P12-04A and P13-04A. Keep provider-specific behavior inside the adapter and require explicit operator approval before running billable queries.

| ID | Work | Acceptance |
| --- | --- | --- |
| P18-01 | Connect and discover | Configure a read-only identity on the selected route, a billing project, location and allowed projects, datasets and tables. Verify Studio shows only authorized metadata and revocation stops access. |
| P18-02 | Bound query execution | Dry-run generated parameterized queries, show estimated bytes and enforce a maximum bytes billed per job. Reject missing estimates and over-limit requests. Test cancellation, timeouts and duplicate submission prevention. |
| P18-03 | Preview and map columns | Page through a bounded result without rerunning the query. Verify exact decimals, large integers, nulls and timestamps. Flag nested or repeated fields without a supported mapping before import. |
| P18-04 | Mirror selected data | Require a stable key and check for nulls and duplicates on every capture. Publish only complete validated results. Preserve the last good mirror and local annotations on failure or schema drift. |
| P18-05 | Run live reports | Execute approved filters and aggregates on explicit refresh. Enforce workspace permissions and query limits on each request. Distinguish live results from local mirrors and show freshness. Verify opening a dashboard starts no billable jobs. |
| P18-06 | Review pilot evidence | Compare preview, mirror and live totals on a fixed fixture. Review estimated and billed bytes, test access loss and rollback, and rerun shared contract tests against both adapters. Record limits and a rollout decision. Keep publishing disabled. |
