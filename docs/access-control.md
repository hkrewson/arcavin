# Groups and access rules

Sign in as the workspace owner and open **Settings → People → Groups & access rules**. Create a group, choose it under **Assign access to**, and check the people who belong to it. A person can join several groups. Groups cannot contain other groups.

Choose a table, then set access to the full table, its fields or its saved views. To make an exception, choose a person in the same menu. Changes save individually. Review the rules before adding members to a group that already has access.

## Share only selected columns

1. Under **Manage saved views**, give the view a name and select the fields to share. Include all inputs needed by any displayed formula.
2. Leave the group's full table setting at **Inherit**. Check that members have no other direct or group grant to the table.
3. Set the saved view to **Read** or **Read and edit**. Members open it under **Views**.

A [saved view](saved-views.md) starts with all rows and only the selected columns. Its filters narrow the displayed records. Hiding columns in the layout leaves them accessible through details and the API. New columns stay out until the owner adds them. Editing the selection changes what all existing recipients can see. From migration 0013, **Read and edit** also permits creating matching records in writable managed views. Review existing grants before upgrading. Denying access to a view leaves independent access to the underlying table intact.

## How rules combine

| Setting | Effect |
| --- | --- |
| Inherit | Remove this rule and use the applicable defaults. |
| No access | Explicitly deny this resource. A table denial also blocks its views. |
| Read | Allow reading. A read-only table also limits its views to reading. |
| Read and edit | Allow changes within the user's role, credential scopes and field restrictions. |

- For the same resource, a personal rule replaces all group rules. Otherwise the most restrictive matching group rule wins. Removing a group, membership or personal rule can therefore expand access.
- Without a table grant, the full table is private. A saved view requires a separate grant and can be shared independently. A field rule can narrow the access provided by either route. It cannot grant access by itself.
- Fields inherit table or view access by default. **A new field on a shared table is shared immediately.** Use a saved view for explicit selection. A formula is hidden if any input in its dependency chain is hidden. A restricted record cannot be deleted.
- Owners retain administrative access. Viewers cannot write. Token scopes and table limits still apply. Formula and source-owned fields remain read-only. Access changes are audited. Open clients refresh periodically. Previously received data cannot be recalled.

## Why a table is read-only

Studio shows whether the viewer role, the current token or the table grant prevents editing. A writable table can still contain protected fields. Personal field rules apply to human members. Review service table grants whenever you add sensitive fields. See the [access matrix](authorization-verification.md) for exports, published interfaces and background work.

## API and rollout

Under `/api/v1/workspaces/{workspace}`, an owner with full scopes can read the directory with `GET /acl` and submit one change with `POST /acl`. For a rule, send exactly one of `principal_id` and `group_id`, the `table_id`, and optionally a `field_id` or `view_id`. Levels are 0 for deny, 1 for read, 2 for edit and null to remove the rule. For example, substitute the IDs of a group and a table to grant read access.

```json
{"operation":"rule","group_id":"<group UUID>","table_id":"<table UUID>","level":1}
```

Use `GET /views` for available views, `GET /views/{view}` for a page and `PATCH /views/{view}/records/{record}` for revision-checked edits. The server evaluates permissions on each request.

Back up the site before applying migration 0010. Existing personal table grants remain in effect. An existing empty grant counts as an explicit denial. Choose **Inherit** to let group access take effect. Run `npm run test:acl` and `npm run test:accounts:browser` with the current development binaries and database to verify the API and Studio workflows.
