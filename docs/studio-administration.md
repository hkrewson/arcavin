# Studio administration · P2.5-07

## People and access

Sign in as a workspace owner with a browser session and open **Settings → People**. Under **People & permissions**, choose **Accounts** to invite someone, search by name or role and filter by setup status. Dismiss a one-time invitation or recovery code after sharing it privately. The code blocks further administration actions in this panel until dismissed.

Use **Groups and rules** to select a group or person and a table. Check group membership, narrow the field list with **Find field rules**, or manage saved views. The search only changes which field rules are shown. Rule changes apply immediately. Review [permission inheritance](access-control.md) and [account recovery](studio-accounts.md) before changing access.

[Desktop rules](evidence/p2.5-07/rules-1440.png) · [Phone rules](evidence/p2.5-07/rules-390.png)

## Check a connection

1. **Settings → System** shows the Studio server version, API and storage at the last successful check. Use **Retry connection** to update them.
2. In **Sources → Agents**, filter by enrollment or recent contact. Use **Refresh** to retrieve the latest poll times. Review the affected connections before rotating an enrollment or revoking an agent.
3. In **Sources → Connections**, search by agent, alias or name. Filter by connector, enabled state or lack of recent agent contact. **Test connection** requests read-only source discovery through the agent. Database credentials stay on the configured host.
4. Under **Import tables**, choose a table, [select its columns and name the destination fields](agents.md#p275-05--choose-columns-and-map-fields). Use **Preview rows** to read a sample. Close the preview, check the name, method and interval, then choose **Create mirror**.

[Connections](evidence/p2.5-07/connections-1440.png) · [Agent setup](agents.md)

## Import related tables

Under **Sources → Import tables**, choose a connection, discover its tables and select **Multiple tables**. Choose 2–12 tables from this connection. Open each table in the configuration panel to name the mirror, map fields and preview the selected columns. Keep each primary key and select at most 300 fields in total.

Choose **Discover relationships**. Review the child and parent columns and clear any relationships you want to omit. Excluding a required column disables its relationship. Refresh after two minutes and review again if the selection changes. Tables can also be imported without links.

Choose a shared dataset, sync method and optional schedule. Import creates the mirrors and graph occurrences and queues their first syncs immediately. Follow each run in **Synchronization**. Open **Relationships** to explore the graph once both tables have published.

[Review a multi-table import](evidence/p2.75-06/batch.png)

## Manage a mirror pair

In a workspace with [pairing enabled](mirror-pairs.md#operator-control), open **Synchronization → Mirror pairs** as an owner with workspace management, table schema and table read access across the workspace.

1. Choose **Pair mirrors** and select a reviewed relationship. Both tables must be idle, published standard mirrors from the same source. Check the parent and child names, source tables, methods, intervals and next runs before continuing.
2. Choose **Manual only** or **Shared interval** and confirm pairing. Both individual schedules pause. A shared interval starts counting from the save time.
3. Use **Refresh pair** to run each saved method. If either mirror is incremental, **Full refresh of both** requests two full snapshots once. Use **Cancel pair refresh** to stop both members together. The last complete publications remain available.
4. Choose **Inspect** for either member to review changes, errors and conflicting records. Match the pair run ID in the two histories. Check both source capture times because the agent reads the two tables separately.
5. After resolving a failure, choose **Retry pair**. If another session has already recovered the pair, review the latest run before requesting another refresh. If source access is blocked, check the connection and both grants. To renew a grant or edit a mapping, unpair first, then open the affected table and review **Sync settings and run history**. Save the corrected settings as an authorized owner before pairing again.
6. To pause future runs, choose **Edit pair schedule → Manual only → Save pair schedule**. To separate the tables, choose **Unpair** and review both schedules before confirming. Both individual schedules remain paused until explicitly resumed.

## Review an existing mirror

**Synchronization** checks the workspace every 15 seconds and shows eight mirrors per page. Search by mirror, dataset, connection, source table or agent. Filter by **Needs attention**, **In progress**, **Published**, **Waiting** or **Disabled**. Filter counts include all matching pages. A recent poll means the agent contacted the gateway within 60 seconds. Check **Last publication** separately to see when the warehouse data last changed.

[View health and recovery controls](evidence/p2.75-08/health.png)

Owners with workspace management and table read access across the workspace can see the summary. Run history and retry controls also require table schema access.

1. Choose **Needs attention**. Check the connection and last poll first. If the agent is silent, check its service and gateway connection. A delayed worker can also leave a run past its deadline.
2. Choose **Run history** to compare the most recent 100 attempts, including duration, changes, failure details and the first conflicting record ID when available. Check the latest failed attempt before acting.
3. Resolve the cause. For schema changes, open the mirror and [review the mapping](#review-an-existing-mirror). For warehouse conflicts, verify the source-owned values against a trusted backup. Retrying never forces an overwrite.
4. Choose **Retry sync** to use the configured method. Incremental mirrors also offer **Retry full snapshot** for a single full run. Both actions use the current owner's authorization. The stored schedule and method stay unchanged. To renew scheduling authorization, save the schedule again.
5. Confirm a new publication in history. If the health check fails, Studio pauses retries until a refresh succeeds. If another session has already retried, review the new run.

**Open table** shows the publication, schedule and write restrictions. Source fields remain read-only. A failed run keeps the last published copy when one exists. Check **Sync settings and run history**, correct the source or conflict, then use **Sync now**. Filter recent runs by scheduled, manual or failed. Counts describe each completed run.

Saving settings checks the current mirror version. If another session changed the schedule, reload settings and review the latest values before resubmitting. Reloading replaces the local draft. Studio prompts if the pre-save check finds an active run that the change would cancel. A run can still begin between the check and the server applying the settings.

[Desktop status](evidence/p2.5-07/sync-1440.png) · [Phone status](evidence/p2.5-07/sync-390.png) · [Run history](evidence/p2.5-07/history.png) · [Synchronization behavior](inward-sync.md)

Verify with `npm run test:browser`, `npm run test:accounts:browser`, `npm run test:studio` and `npm run test:sync:browser` using disposable fixtures. No schema migration is required.
