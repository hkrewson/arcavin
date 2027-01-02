# SEC-05 authorization and API verification

P13-01 and P13-05 were verified locally with disposable PostgreSQL data, a candidate server image and test credentials. This evidence covers application permissions. Public ingress remains disabled.

## Access matrix

A request needs a current credential, an enabled principal, membership in the target workspace, an allowed role and the required credential scopes. Table IDs on a credential further narrow access. The server applies these checks even when Studio hides a control. Changes recheck authority inside the transaction.

| Principal or credential | Allowed with the required grants | Denied or limited |
| --- | --- | --- |
| Owner with all scopes | Manage members, grants, sources, schema, publication and automation. Read and edit workspace tables. | Other workspaces and another person's personal views remain inaccessible. |
| Editor | Read granted tables or shared views. Write permitted fields with edit access. | No workspace administration, schema changes or automation control. Read grants alone cannot create, edit or delete records. |
| Viewer | Read permitted projections, export readable table fields and maintain personal views. | No record changes, shared view administration, source registration or automation history. |
| Service with editor role | Use a scoped API credential and explicit table grants. The test service can create a record on one granted table. | No password session or workspace administration. A removed grant blocks reads, exports and replay of a previous create. A revoked token fails authentication. |
| Limited owner token | Only permitted actions within its table list. A read token can export a listed table. | Owner status cannot override missing scopes or a table list. Combining a table list with workspace management is invalid. |
| Deployment operator | Use host access and the external backup key to create or restore an encrypted archive. A database dump contains the entire workspace. | Studio roles do not confer backup privileges. Restore requires an uninitialized site, one workspace and one active human owner. Prior credentials are quarantined before new access is issued. |

## How to interpret a decision

- **Tables and fields.** The [access rules](access-control.md) resolve a direct rule before group defaults. Conflicting group grants use the lowest level. An unreadable table returns 404. For readable tables, the permissions response reports the first write restriction as viewer role, token scope or table grant. Studio shows it beside the record count. Individual fields can still be read-only. Calculated and source-managed values retain their own restrictions.
- **Records and exports.** A record ID or prior request receipt grants no rights. The server projects records using current access, including formula dependencies. Search, history, cached results, batch operations and selected exports must honor restrictions. A saved view grant alone cannot use the underlying table export endpoint. Hiding a column in a layout provides no confidentiality.
- **Views and interfaces.** A personal view requires its creator's continuing access. A table denial blocks shared views. Publication also requires audience membership and access to the underlying view and required fields. A release cannot grant missing data rights. Removing membership, withdrawing publication or restricting required inputs can remove a result.
- **Automations.** Administration and run history require workspace management and the full scope set. A worker rechecks authority before execution. Credential revocation or role loss blocks queued work. A session-backed rule retains its owner authorization after normal logout. Disable the rule or remove authority to stop it.
- **Sources.** Source and agent administration require workspace management. A management-only credential can list sources even though it cannot administer ACLs or automations. Treat this scope as privileged. Browser account administration requires an authenticated Studio session.
- **Audit.** Token issuance records actor, target principal, token ID, scopes, table ceiling and expiry. Grant changes identify the subject, resource and level or actions. Record creation identifies the actor, table, record and revision. The fixture checks event metadata for raw credentials and a unique private record value. These are change events. Denial monitoring and response are tracked under SEC-08.

## Reproduce the checks

Use the development database and current API, worker and script runner images. The identity harness creates a temporary database and a loopback API for each suite. The workspace integration job runs the authorization checks.

| Check | Evidence |
| --- | --- |
| `npm run test:authorization` | Role and token matrix, source and agent denials, revoked grants, hidden values, issuance and revocation audit data. Valid JSON at 16 KiB for ACL changes and 256 KiB for record creation succeeds. One additional byte returns 400. Record pages accept 200 and reject 0 and 201. Export rejects 101 selected IDs. |
| `npm run test:identity` and `npm run test:acl` | Cross-workspace isolation, expiry, disabled accounts, group conflicts, saved views, restricted formulas, search, exports, command replay and interface audiences. |
| `npm run test:automations` | Denied rule changes, run requests and history, empty queue after denied attempts, worker rechecks, webhook redaction and script rollback. |
| `npm run test:migrations` | The quarantine transaction invalidates prior tokens, passwords, setup codes, factor state, recovery hashes and pending challenges. The test rolls back before issuing replacement access. |
| Chromium access and read-only table tests | Seven checks including revoked access, keyboard use, narrow and desktop layouts, the read-only explanation and hidden write controls. |

## Remaining risks and owners

| Risk | Responsible role and follow-up |
| --- | --- |
| A service table grant includes newly added fields. Personal field rules target human members. | Workspace owner reviews service grants before adding sensitive columns. Use a separate table containing only approved fields when a service needs a subset. |
| Exports and prior responses can persist after revocation. | Data owner controls recipients, retention and disposal of downloaded data. |
| Host or backup key access can expose the complete workspace. | Deployment operator separates keys from archives and rehearses full encrypted recovery before rollout. The local quarantine test covers the database stage only. |
| Per-request size checks do not control overall traffic. | Platform operator verifies load limits and edge throttling under SEC-07 and SEC-09. |
| Connectors, scripts and external destinations cross additional trust boundaries. | Platform maintainer verifies isolation under SEC-06. Security reviewer verifies logging and independent readiness under SEC-08 and SEC-10. |
